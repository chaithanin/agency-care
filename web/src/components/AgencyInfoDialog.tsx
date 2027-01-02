import { useEffect, useState } from 'react';
import { toast } from './toast';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, Stack, Tooltip, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditIcon from '@mui/icons-material/Edit';
import PhoneIcon from '@mui/icons-material/Phone';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import { statusColor, statusLabel } from '../utils/status';
import AddAgencyDialog from './AddAgencyDialog';
import LoadError from './LoadError';
import StaffName from './StaffName';
import { agencyApproval } from '../api/agencyApproval';
import { confirmAction } from './confirm';
import ReasonDialog from './ReasonDialog';

/**
 * ป๊อบอัพข้อมูล agency — เปิดจากชื่อ agency (เช่นในหน้า Matrix)
 * ดูข้อมูลหลักได้ทันที และกด Edit เพื่อเข้าฟอร์มเต็มของ /agencies (ฟอร์มเดียวกัน ไม่ต้องดูแลสองที่)
 */
export default function AgencyInfoDialog({
  agencyId, onClose, onSaved,
}: { agencyId: string | null; onClose: () => void; onSaved?: () => void }) {
  const [data, setData] = useState<any | null>(null);
  const [err, setErr] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [askReason, setAskReason] = useState(false);
  // Submitting for management sign-off. The server has had this since it was written and no
  // screen ever called it, so no agency was ever in the queue.
  const [submitting, setSubmitting] = useState(false);
  const submitForApproval = async () => {
    if (!agencyId) return;
    const ok = await confirmAction({
      title: `Send ${data?.name ?? 'this agency'} for approval?`,
      message: 'It goes to Agency -> Approvals for an administrator to approve or send back. '
        + 'Nothing is emailed to the agency until somebody approves it.',
      confirmLabel: 'Send for approval',
    });
    if (!ok) return;
    setSubmitting(true);
    try {
      await agencyApproval.submit(agencyId);
      toast.success('Sent for approval');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setSubmitting(false); }
  };
  const requestAgency = async (value: string) => {
    if (!agencyId) return;
    setAskReason(false);
    const reason = value || undefined;
    setRequesting(true);
    try {
      await api.post('/agency-transfers', { agencyId, reason, kind: 'transfer' });
      setErr('');
      toast.success('Request sent — a manager will review it.');
    } catch (e) { setErr(errMsg(e)); } finally { setRequesting(false); }
  };

  const load = () => {
    if (!agencyId) return;
    setData(null); setErr('');
    api.get(`/agencies/${agencyId}`).then((r) => setData(r.data)).catch((e) => setErr(errMsg(e)));
  };
  useEffect(load, [agencyId]);

  if (!agencyId) return null;

  const Row = ({ label, value }: { label: string; value?: any }) =>
    value === null || value === undefined || value === '' ? null : (
      <Stack direction="row" spacing={1} sx={{ py: 0.4 }}>
        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 118, flexShrink: 0 }}>{label}</Typography>
        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{String(value)}</Typography>
      </Stack>
    );

  const yn = (v?: boolean | null) => (v === true ? 'Yes' : v === false ? 'No' : undefined);
  // `tags` is one comma-separated string on the agency, which is how AgenciesPage reads it too
  const tagList: string[] = String(data?.tags ?? '').split(',').map((x: string) => x.trim()).filter(Boolean);
  // `assignments[].employee` is the Employee relation (agency.service `get`) - an EMPLOYEE id.
  const sellerEmp: { id: string; name: string } | undefined = data?.assignments?.find((a: any) => a.isActive)?.employee ?? data?.assignments?.[0]?.employee;
  // the co-sellers, when the agency has any (owner, 2026-12-22; several since 2026-12-28); the server
  // sends the main seller first
  const coEmps: { id: string; name: string }[] = (data?.assignments ?? [])
    .filter((a: any) => a.isActive && a.seat === 'co' && a.employee?.name && a.employee.id !== sellerEmp?.id)
    .map((a: any) => a.employee);
  const seller = data?.assignments?.find((a: any) => a.isActive)?.employee?.name
    ?? data?.assignments?.[0]?.employee?.name ?? data?.ownerName;

  return (
    <>
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', pb: 1 }}>
          <Box sx={{ pr: 1 }}>
            <Typography fontWeight={800}>{data?.name ?? 'Agency'}</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              {data?.code && <Chip size="small" variant="outlined" label={data.code} />}
              {data?.isFocus && <Chip size="small" color="warning" label="⭐ Focus" />}
              {data?.level && <Chip size="small" label={`Level ${data.level}`} />}
              {data?.tier && <Chip size="small" variant="outlined" label={data.tier} />}
              {data?.status && (
                <Chip size="small" label={statusLabel(data.status)}
                  color={statusColor(data.status)} />
              )}
              {/* ไม่โชว์ป้าย legacy — ตอนนี้ agency ทุกตัวเป็น legacy ป้ายจึงไม่ได้บอกอะไร */}
            </Stack>
          </Box>
          <Tooltip title="Close">
            <IconButton size="small" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
          </Tooltip>
        </DialogTitle>

        <DialogContent dividers>
          {err && !data && <LoadError what="this agency" error={err} onRetry={load} compact />}
          {err && data && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          {!data && !err ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}><CircularProgress /></Box>
          ) : data && (
            <>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>Contact</Typography>
              <Row label="Phone" value={data.phone} />
              <Row label="Email" value={data.email} />
              {sellerEmp?.name ? (
                <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 0.4 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 118, flexShrink: 0 }}>Responsible</Typography>
                  <StaffName name={sellerEmp.name} employeeId={sellerEmp.id} size={20} />
                </Stack>
              ) : <Row label="Responsible" value={seller} />}
              {coEmps.length > 0 && (
                <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ py: 0.4 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 118, flexShrink: 0, pt: 0.3 }}>
                    {coEmps.length === 1 ? 'Co-seller' : 'Co-sellers'}
                  </Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                    {coEmps.map((e) => <StaffName key={e.id} name={e.name} employeeId={e.id} size={20} />)}
                  </Stack>
                </Stack>
              )}

              <Divider sx={{ my: 1.2 }} />
              <Typography variant="caption" color="text.secondary" fontWeight={700}>Status</Typography>
              <Row label="Pipeline stage" value={data.pipelineStage} />
              <Row label="Approval" value={data.approvalStatus} />
              <Row label="Verification" value={data.verificationStatus} />
              <Row label="Agreement active" value={yn(data.agreementActive)} />
              <Row label="Agency score" value={data.agencyScoreNum} />

              <Divider sx={{ my: 1.2 }} />
              {/* What the agency is worth to us and how warm the relationship is — asked for
                  2026-10-26, because the popup said everything except the three things somebody
                  opening it from the Matrix actually wants to know. */}
              <Typography variant="caption" color="text.secondary" fontWeight={700}>Activity</Typography>
              <Row label="Total units sold" value={data.totalUnitsSold ?? 0} />
              <Row label="Last units sold" value={data.lastUnitsSold} />
              <Row
                label="Visits this month"
                value={typeof data.visitsThisMonth === 'number' ? data.visitsThisMonth : undefined}
              />
              {!!tagList.length && (
                <Stack direction="row" spacing={1} sx={{ py: 0.4 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ minWidth: 118, flexShrink: 0 }}>Tags</Typography>
                  <Stack direction="row" gap={0.5} flexWrap="wrap">
                    {tagList.map((t: string) => (
                      <Chip key={t} size="small" variant="outlined" label={t} sx={{ height: 20, fontSize: 11 }} />
                    ))}
                  </Stack>
                </Stack>
              )}
              <Divider sx={{ my: 1 }} />

              <Typography variant="caption" color="text.secondary" fontWeight={700}>Profile</Typography>
              <Row label="Physical office" value={yn(data.physicalOffice)} />
              <Row label="Sells our projects" value={yn(data.sellsOurProjects)} />
              <Row label="Advertises us" value={yn(data.advertisesOurProjects)} />
              <Row label="Paid ads" value={yn(data.paidAds)} />
              <Row label="Zone" value={data.zone} />
              <Row label="Province" value={data.province} />
              <Row label="Address" value={data.address} />
              <Row label="Note" value={data.note} />

              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
                {data.phone && (
                  <Button size="small" variant="outlined" startIcon={<PhoneIcon />}
                    component="a" href={`tel:${data.phone}`}>Call</Button>
                )}
                <Button size="small" variant="outlined" startIcon={<OpenInNewIcon />}
                  component="a" href={`/agencies/${agencyId}`} target="_blank">
                  Open full page
                </Button>
              </Stack>
            </>
          )}
        </DialogContent>

        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="contained" startIcon={<EditIcon />} disabled={!data}
            onClick={() => setEditOpen(true)} sx={{ mr: 'auto' }}>
            Edit / add details
          </Button>
          {/* Management sign-off. Only offered while it is still a draft or already waiting —
              an approved or plain active agency has nothing to submit. */}
          {['draft', 'pending_approval'].includes(String(data?.approvalStatus ?? '')) && (
            <Button
              disabled={!data || submitting || data?.approvalStatus === 'pending_approval'}
              onClick={submitForApproval}
            >
              {data?.approvalStatus === 'pending_approval' ? 'Waiting for approval' : 'Send for approval'}
            </Button>
          )}
          {/* ขอโอน/ดึง agency นี้มาดูแล (Pull Agency) */}
          <Button disabled={!data || requesting} onClick={() => setAskReason(true)}>Request agency</Button>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>

      <ReasonDialog
        open={askReason}
        title="Request this agency"
        label="Reason"
        description="Why do you want to take over this agency? A manager reviews the request."
        confirmLabel="Send request"
        onCancel={() => setAskReason(false)}
        onConfirm={requestAgency}
      />

      {/* ฟอร์มเต็มตัวเดียวกับหน้า /agencies */}
      <AddAgencyDialog
        open={editOpen}
        editFor={data as any}
        onClose={() => setEditOpen(false)}
        onSaved={() => { setEditOpen(false); load(); onSaved?.(); }}
      />
    </>
  );
}
