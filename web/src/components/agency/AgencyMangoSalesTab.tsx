import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { usePageState } from '../../hooks/usePageState';
import { TableSkeletonBlock } from '../Skeletons';
import EmptyState from '../EmptyState';
import MangoCustomerDialog from '../MangoCustomerDialog';

/**
 * This agency's sales in the Mango sales report (owner, 2026-11-20: "the agency page shows its
 * Mango sales"). Managers and admins only, like the Agency Sales page it comes from.
 *
 * The agency is matched to Mango's agents by name, or by a link a manager made by hand on Agency
 * Sales; every Mango agent counted here is listed, so a reader can see what was matched.
 */

interface Line { agentCode: string; name: string; link: { manual?: boolean } | null; units: number; bookings: number; cancelled: number; firstSale: string; lastSale: string }
interface Booking {
  id: string; project: string; building: string | null; unit: string; units: number; customerName: string | null;
  unitStatus: string | null; bookDate: string; contractDate: string | null; price: number; cancelStatus: string | null; saleStaff: string | null;
}
interface Data {
  definition: string;
  imports: { id: string; project: string; uploadedAt: string }[];
  lines: Line[];
  totals: { units: number; bookings: number; cancelled: number; value: number; lastSale: string };
  rows: Booking[];
}

const day = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');
const money = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function AgencyMangoSalesTab({ agencyId }: { agencyId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the customer opened is a step of the history: Back closes it (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [customer, setCustomer, setCustomerHere] = usePageState<string | null>('agencyMango.customer', null, { step: true });

  useEffect(() => {
    setData(null);
    setError(null);
    api.get<Data>(`/agency-sales/agency/${agencyId}`).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [agencyId]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <TableSkeletonBlock rows={5} />;
  if (!data.imports.length) {
    return <EmptyState title="No Mango report uploaded yet" message="Upload one on Agencies → Agency Sales." />;
  }
  if (!data.lines.length) {
    return (
      <EmptyState
        title="No sales in the Mango reports uploaded"
        message={`Projects uploaded: ${data.imports.map((i) => i.project).join(', ')}. If this agency sold under another name, link it by hand on Agencies → Agency Sales.`}
      />
    );
  }

  return (
    <Box>
      <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
        <Chip color="primary" label={`${data.totals.units} units`} />
        <Chip variant="outlined" label={`${data.totals.bookings} bookings${data.totals.cancelled ? ` (${data.totals.cancelled} cancelled/moved)` : ''}`} />
        <Chip variant="outlined" label={`Last sale ${day(data.totals.lastSale)}`} />
        <Chip variant="outlined" label={`Contract value ${money(data.totals.value)}`} />
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" mb={1}>
        As {data.lines.map((l) => `${l.name} (Mango ${l.agentCode}${l.link?.manual ? ', linked by hand' : ''})`).join('; ')}.
        {' '}{data.definition}
      </Typography>
      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{ minWidth: 820, '& td, & th': { whiteSpace: 'nowrap' } }}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Book date</TableCell><TableCell>Project</TableCell><TableCell>Unit</TableCell><TableCell>Customer</TableCell>
              <TableCell>Unit status</TableCell><TableCell>Contract</TableCell><TableCell align="right">Price</TableCell>
              <TableCell>Cancel status</TableCell><TableCell>Sales staff</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.rows.map((x) => (
              <TableRow key={x.id} sx={x.cancelStatus ? { '& td': { color: 'text.secondary' } } : undefined}>
                <TableCell>{day(x.bookDate)}</TableCell>
                <TableCell>{x.project}</TableCell>
                <TableCell>{[x.building, x.unit].filter(Boolean).join(' ')}{x.units > 1 ? ` (${x.units} units)` : ''}</TableCell>
                <TableCell>
                  {x.customerName
                    ? <Link component="button" type="button" onClick={() => setCustomer(x.customerName)}>{x.customerName}</Link>
                    : ''}
                </TableCell>
                <TableCell>{x.unitStatus}</TableCell>
                <TableCell>{day(x.contractDate)}</TableCell>
                <TableCell align="right">{money(x.price)}</TableCell>
                <TableCell>{x.cancelStatus}</TableCell>
                <TableCell>{x.saleStaff}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Button size="small" sx={{ mt: 1 }} component={RouterLink} to="/agencies?section=sales">Open Agency Sales</Button>
      <MangoCustomerDialog name={customer} onClose={() => setCustomer(null)} onLeave={() => setCustomerHere(null)} />
    </Box>
  );
}
