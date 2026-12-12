import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Card, CardContent, Chip, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material';
import PhoneIcon from '@mui/icons-material/Phone';
import SmartphoneIcon from '@mui/icons-material/Smartphone';
import EmailIcon from '@mui/icons-material/Email';
import HandshakeIcon from '@mui/icons-material/Handshake';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import StaffName from '../StaffName';
import { DealSourceBadge } from './DealCardFacts';
import { whenText } from './dealCard';
import { NEW_LEADS_TITLE, newLeadsSubtitle, type NewLeadCard, type NewLeadsColumnData } from './newLeads';

/**
 * The Online Pipeline's first column (2026-12-12): online leads that have no deal yet, before the first
 * stage. They are customers, not deals - not counted in the board's totals, not draggable. Create Deal
 * makes the deal (POST /deals/from-lead/:id, as the customer page does) and hands its id back, so the
 * page refreshes the board and opens the deal where it stands rather than leaving for the Leads board.
 */
export default function NewLeadsColumn({ column, onCreated }: {
  column: NewLeadsColumnData;
  /** A deal was made, or the customer already had an open one: its id. */
  onCreated: (dealId: string) => void;
}) {
  const [creating, setCreating] = useState<string | null>(null);

  const createDeal = async (lead: NewLeadCard) => {
    setCreating(lead.id);
    try {
      const { data } = await api.post<{ dealId: string }>(`/deals/from-lead/${lead.id}`, {});
      toast.success(`Deal created for ${lead.name}`);
      onCreated(data.dealId);
    } catch (e: any) {
      const d = e?.response?.data;
      // somebody made one a moment ago: open that one
      if (d?.code === 'LEAD_HAS_OPEN_DEAL' && d?.dealId) onCreated(d.dealId);
      else toast.error(errMsg(e));
    } finally {
      setCreating(null);
    }
  };

  const count = column.count ?? 0;
  return (
    <Box sx={{ width: { xs: 280, sm: 320 }, flexShrink: 0 }}>
      <Tooltip title="Online leads that have no deal yet. They are customers, not deals: the deal totals do not count them. Create Deal puts one on the board.">
        <Box sx={{ bgcolor: '#475569', color: '#fff', px: 1.5, py: 0.75, borderRadius: '8px 8px 0 0' }}>
          <Typography fontWeight={700} fontSize={13} noWrap>{NEW_LEADS_TITLE}</Typography>
          <Typography fontSize={11} sx={{ opacity: 0.9 }}>{newLeadsSubtitle(column)}</Typography>
        </Box>
      </Tooltip>
      <Box sx={{
        bgcolor: 'background.paper', border: '1px dashed', borderTop: 'none', borderColor: 'divider',
        borderRadius: '0 0 8px 8px', minHeight: 100, maxHeight: '68vh', overflowY: 'auto', p: 0.75,
      }}>
        {column.unavailable && (
          <Typography fontSize={12} color="error" sx={{ textAlign: 'center', py: 2, px: 1 }}>
            The new leads could not be read. Refresh to try again.
          </Typography>
        )}
        {column.items.map((it) => (
          <NewLeadEntry key={it.id} it={it} busy={creating === it.id} disabled={!!creating} onCreate={() => createDeal(it)} />
        ))}
        {!column.unavailable && count === 0 && (
          <Typography fontSize={11} color="text.disabled" sx={{ textAlign: 'center', py: 2 }}>Empty</Typography>
        )}
        {column.truncated && (
          <Typography fontSize={11} color="text.secondary" sx={{ textAlign: 'center', py: 1 }}>
            The newest {column.items.length} of {count} are shown.{' '}
            <Link component={RouterLink} to="/online-sale">Online Leads</Link> lists them all.
          </Typography>
        )}
      </Box>
    </Box>
  );
}

function NewLeadEntry({ it, busy, disabled, onCreate }: { it: NewLeadCard; busy: boolean; disabled: boolean; onCreate: () => void }) {
  return (
    <Card sx={{ mb: 0.75, boxShadow: 0, border: '1px solid', borderColor: 'divider', '&:hover': { borderColor: 'primary.main' } }}>
      <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
        <Link component={RouterLink} to={`/customers/${it.id}`} underline="hover" color="inherit"
          sx={{ display: 'block', fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {it.name || '(no name)'}
        </Link>
        <Typography fontSize={10.5} color="text.secondary">Arrived {whenText(it.arrivedAt)}</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
          <DealSourceBadge source={it.leadSource} />
          {it.nationality && <Chip size="small" label={it.nationality} variant="outlined" sx={{ height: 18, fontSize: 10, maxWidth: 110 }} />}
          {it.projects.slice(0, 2).map((p) => <Chip key={p} size="small" label={p} sx={{ height: 18, fontSize: 10, maxWidth: 140 }} />)}
        </Box>
        <Stack gap={0.5} alignItems="flex-start" sx={{ mt: 0.75 }}>
          {it.sellers.map((s) => (
            <StaffName key={s.id} employeeId={s.id} name={s.name ?? 'Unknown seller'} size={24} sub={s.left ? 'Has left' : undefined} />
          ))}
          {!it.sellers.length && it.sellerName && <StaffName name={it.sellerName} size={24} sub="Name on the record only" />}
          {!it.sellers.length && !it.sellerName && <Chip size="small" variant="outlined" color="warning" label="No seller yet" sx={{ height: 20, fontSize: 11 }} />}
        </Stack>
        <Stack direction="row" alignItems="center" spacing={0.25} sx={{ mt: 0.5 }}>
          <Tooltip title={it.phone || 'No phone'}><span>
            <IconButton component="a" size="small" aria-label={it.phone ? `Call ${it.phone}` : 'No phone number'} disabled={!it.phone} href={it.phone ? `tel:${it.phone}` : undefined}>
              <PhoneIcon sx={{ fontSize: 17 }} color={it.phone ? 'primary' : 'disabled'} />
            </IconButton>
          </span></Tooltip>
          <Tooltip title={it.mobile || 'No mobile'}><span>
            <IconButton component="a" size="small" aria-label={it.mobile ? `Send SMS to ${it.mobile}` : 'No mobile number'} disabled={!it.mobile} href={it.mobile ? `sms:${it.mobile}` : undefined}>
              <SmartphoneIcon sx={{ fontSize: 17 }} color={it.mobile ? 'primary' : 'disabled'} />
            </IconButton>
          </span></Tooltip>
          <Tooltip title={it.email || 'No e-mail'}><span>
            <IconButton component="a" size="small" aria-label={it.email ? `Email ${it.email}` : 'No email address'} disabled={!it.email} href={it.email ? `mailto:${it.email}` : undefined}>
              <EmailIcon sx={{ fontSize: 17 }} color={it.email ? 'primary' : 'disabled'} />
            </IconButton>
          </span></Tooltip>
          <Box sx={{ flex: 1 }} />
          <Button size="small" variant="contained" startIcon={<HandshakeIcon />} disabled={disabled} onClick={onCreate}
            aria-label={`Create a deal for ${it.name}`} sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}>
            {busy ? 'Creating…' : 'Create Deal'}
          </Button>
        </Stack>
      </CardContent>
    </Card>
  );
}
