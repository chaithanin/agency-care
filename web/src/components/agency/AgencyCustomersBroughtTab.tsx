import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Chip, InputAdornment, LinearProgress, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { api, errMsg } from '../../api/client';
import LoadError from '../LoadError';
import TruncatedNotice from '../TruncatedNotice';
import { StaffNames } from '../StaffName';
import { formatDate, formatMoney } from '../../utils/format';

/**
 * Every customer this agency has brought us (owner, 2026-12-10), one row each - from its leads, the
 * office visits where it brought a customer, the appointments it brought one to, and its deals.
 *
 * The server joins the four (`GET /agencies/:id/customers-brought`, customers-brought.rules.ts) and
 * says how each figure is counted; this tab shows the rows, a search and the basis. A row for another
 * seller's customer comes without a phone or a link, and says so.
 */

type Source = 'lead' | 'office_visit' | 'appointment' | 'deal';

interface Row {
  key: string;
  name: string;
  phone: string | null;
  firstBroughtAt: string | null;
  lastActivityAt: string | null;
  officeVisits: number;
  appointments: number;
  deals: {
    count: number; open: number; won: number; lost: number;
    furthestStage: { key: string; label: string; won: boolean; lost: boolean } | null;
    wonUnits: number; salesValue: number; rentalValue: number; rentalDeals: number;
  };
  lead: { primaryType: string | null; status: string | null; registeredHere: boolean } | null;
  leadId: string | null;
  sellers: { employeeId?: string | null; userId?: string | null; name: string }[];
  sellerBasis: 'lead_owner' | 'deal_sale' | 'visit_sale' | 'appointment_sale' | null;
  sources: Source[];
  masked: boolean;
  maskedLabel: string | null;
}

interface Answer {
  rows: Row[];
  totals: {
    customers: number; leadsRegistered: number; visits: number; officeVisits: number; appointments: number;
    deals: number; wonDeals: number; wonUnits: number; salesValue: number; rentalValue: number; rentalDeals: number; masked: number;
  };
  basis: Record<string, string>;
  truncated: boolean;
  cap: number;
}

const SOURCE_LABEL: Record<Source, string> = {
  lead: 'Lead', office_visit: 'Office visit', appointment: 'Appointment', deal: 'Deal',
};
const SELLER_BASIS: Record<NonNullable<Row['sellerBasis']>, string> = {
  lead_owner: 'Seller on the lead',
  deal_sale: 'Sale on the latest deal (no lead)',
  visit_sale: 'Sale on the latest office visit (no lead)',
  appointment_sale: 'Sale on the latest appointment (no lead)',
};
const BASIS_ORDER: [string, string][] = [
  ['customers', 'Customers'], ['leads', 'Leads'], ['visits', 'Office visits'], ['appointments', 'Appointments'],
  ['deals', 'Deals'], ['dates', 'Dates'], ['phones', 'Phone numbers'], ['privacy', 'Privacy'],
];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const words = (s: string | null | undefined) => (s ?? '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const digits = (s: string) => s.replace(/\D/g, '');

export default function AgencyCustomersBroughtTab({ agencyId }: { agencyId: string }) {
  const navigate = useNavigate();
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    api.get<Answer>(`/agencies/${agencyId}/customers-brought`)
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [agencyId, retry]);

  const shown = useMemo(() => {
    const rows = data?.rows ?? [];
    const term = q.trim().toLowerCase();
    if (!term) return rows;
    const num = digits(term);
    return rows.filter((r) =>
      r.name.toLowerCase().includes(term)
      || (num.length >= 3 && !!r.phone && digits(r.phone).includes(num))
      || r.sellers.some((s) => s.name.toLowerCase().includes(term))
      || (r.deals.furthestStage?.label ?? '').toLowerCase().includes(term));
  }, [data, q]);

  if (error) return <LoadError what="the customers this agency brought" error={error} onRetry={() => setRetry((n) => n + 1)} />;
  if (!data) return <LinearProgress />;

  const t = data.totals;
  return (
    <Stack spacing={1.5}>
      {data.truncated && <TruncatedNotice cap={data.cap} what="records of each kind" />}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          <b>{plural(t.customers, 'customer')}</b>
          {' · '}{plural(t.leadsRegistered, 'lead')} registered
          {' · '}{plural(t.visits, 'visit')}
          {' · '}{plural(t.deals, 'deal')}
          {' · '}{plural(t.wonUnits, 'unit')} won
          {t.salesValue > 0 && <> · {formatMoney(t.salesValue)} sales</>}
          {t.rentalValue > 0 && <> · {formatMoney(t.rentalValue)} rental</>}
        </Typography>
        <TextField
          size="small" placeholder="Search name, phone, seller or stage" value={q} onChange={(e) => setQ(e.target.value)}
          sx={{ minWidth: { sm: 280 } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          inputProps={{ 'aria-label': 'Search the customers this agency brought' }}
        />
      </Stack>

      {!data.rows.length ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
          No customers recorded for this agency yet: no leads registered to it, no office visits or appointments where it
          brought a customer, and no deals.
        </Typography>
      ) : (
        <TableContainer sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>Customer</TableCell>
                <TableCell>Phone</TableCell>
                <TableCell>First brought</TableCell>
                <TableCell>Last activity</TableCell>
                <TableCell align="right">Visits</TableCell>
                <TableCell align="right">Appointments</TableCell>
                <TableCell>Deals / stage</TableCell>
                <TableCell>Won units / value</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((r) => {
                const link = !r.masked && r.leadId ? `/customers/${r.leadId}` : null;
                const d = r.deals;
                return (
                  <TableRow
                    key={r.key} hover={!!link}
                    sx={{ cursor: link ? 'pointer' : 'default', ...(r.masked ? { '& td': { color: 'text.secondary' } } : {}) }}
                    onClick={link ? () => navigate(link) : undefined}
                    tabIndex={link ? 0 : undefined}
                    onKeyDown={link ? (e) => { if (e.key === 'Enter') navigate(link); } : undefined}
                    aria-label={link ? `Open ${r.name}` : undefined}
                  >
                    <TableCell sx={{ minWidth: 160 }}>
                      <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                      {r.masked ? (
                        <Typography variant="caption" color="text.secondary">{r.maskedLabel}</Typography>
                      ) : (
                        <Typography variant="caption" color="text.disabled">
                          {r.sources.map((s) => SOURCE_LABEL[s]).join(' · ')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.phone || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.firstBroughtAt)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.lastActivityAt)}</TableCell>
                    <TableCell align="right">{r.officeVisits}</TableCell>
                    <TableCell align="right">{r.appointments}</TableCell>
                    <TableCell sx={{ minWidth: 130 }}>
                      {d.count ? (
                        <>
                          <Typography variant="body2">{plural(d.count, 'deal')}</Typography>
                          {d.furthestStage && (
                            <Chip size="small" variant="outlined" label={d.furthestStage.label}
                              color={d.furthestStage.won ? 'success' : d.furthestStage.lost ? 'default' : 'info'} />
                          )}
                        </>
                      ) : <Typography variant="body2" color="text.disabled">—</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {d.won ? (
                        <>
                          <Typography variant="body2">{plural(d.wonUnits, 'unit')}</Typography>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {[d.salesValue > 0 ? `${formatMoney(d.salesValue)} sale` : null,
                              d.rentalValue > 0 ? `${formatMoney(d.rentalValue)} rental` : null].filter(Boolean).join(' · ') || 'Value not recorded'}
                          </Typography>
                        </>
                      ) : <Typography variant="body2" color="text.disabled">—</Typography>}
                    </TableCell>
                    <TableCell sx={{ minWidth: 150 }}>
                      <Tooltip title={r.sellerBasis ? SELLER_BASIS[r.sellerBasis] : ''} disableHoverListener={!r.sellerBasis}>
                        <Box><StaffNames people={r.sellers} size={32} /></Box>
                      </Tooltip>
                    </TableCell>
                    <TableCell>
                      {r.lead ? (
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                          <Chip size="small" label={words(r.lead.primaryType) || 'Lead'} />
                          {r.lead.status && r.lead.status !== 'active' && <Chip size="small" variant="outlined" label={words(r.lead.status)} />}
                        </Stack>
                      ) : (
                        <Typography variant="caption" color="text.disabled">No lead</Typography>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!shown.length && (
                <TableRow><TableCell colSpan={10} align="center">
                  <Typography variant="body2" color="text.secondary">No customer matches “{q.trim()}”.</Typography>
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Box sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
        <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" gutterBottom>How this is counted</Typography>
        {BASIS_ORDER.filter(([k]) => data.basis[k]).map(([k, label]) => (
          <Typography key={k} variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
            <b>{label}.</b> {data.basis[k]}
          </Typography>
        ))}
      </Box>
    </Stack>
  );
}
