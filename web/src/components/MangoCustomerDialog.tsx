import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { TableSkeletonBlock } from './Skeletons';

/**
 * One customer's bookings in the Mango sales report, across every project uploaded and every
 * agency they bought through (owner, 2026-11-20: "click to see the customer's data").
 *
 * Most Mango buyers are not Agency Care customers (13 of 567 were, on 2026-11-20), so the dialog
 * is built from the report itself and offers the customer page only when there is one to open.
 */

interface Booking {
  id: string; project: string; building: string | null; unit: string; units: number; agentName: string | null;
  customerType: string | null; unitStatus: string | null; bookDate: string; contractDate: string | null;
  transferDate: string | null; price: number; paidAmount: number | null; cancelStatus: string | null; saleStaff: string | null;
}
interface Customer {
  name: string;
  record: { id: string; name: string } | null;
  sameNameInCustomers: number;
  totals: { units: number; bookings: number; value: number; paid: number };
  rows: Booking[];
}

const money = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const day = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');

export default function MangoCustomerDialog({ name, onClose, onLeave }: {
  name: string | null;
  onClose: () => void;
  /**
   * Closes it where it is, for a link that leaves the page: a box opened as a step of the history
   * (usePageState's `step`) would otherwise step Back in the same click and undo the link. The
   * caller passes its third setter, e.g. `onLeave={() => setOpenedHere(null)}`.
   */
  onLeave?: () => void;
}) {
  const [data, setData] = useState<Customer | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!name) return;
    setData(null);
    setError(null);
    api.get<Customer>('/agency-sales/customer', { params: { name } }).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [name]);

  return (
    <Dialog open={!!name} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>{data?.name ?? name}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error">{error}</Alert> : !data ? <TableSkeletonBlock rows={4} /> : (
          <>
            <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" mb={2}>
              <Chip label={`${data.totals.units} unit${data.totals.units === 1 ? '' : 's'}`} color="primary" />
              <Chip variant="outlined" label={`${data.totals.bookings} booking${data.totals.bookings === 1 ? '' : 's'}`} />
              <Chip variant="outlined" label={`Contract value ${money(data.totals.value)}`} />
              <Chip variant="outlined" label={`Paid ${money(data.totals.paid)}`} />
              <Box flex={1} />
              {data.record ? (
                <Button size="small" variant="contained" component={RouterLink} to={`/customers/${data.record.id}`} onClick={onLeave ?? onClose}>
                  Open customer page
                </Button>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  {data.sameNameInCustomers > 1
                    ? `${data.sameNameInCustomers} customers in Agency Care have this name, so none is linked.`
                    : 'Not in Agency Care customers yet.'}
                </Typography>
              )}
            </Stack>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={{ minWidth: 1000, '& td, & th': { whiteSpace: 'nowrap' } }}>
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                    <TableCell>Book date</TableCell><TableCell>Project</TableCell><TableCell>Unit</TableCell>
                    <TableCell>Agency</TableCell><TableCell>Type</TableCell><TableCell>Unit status</TableCell>
                    <TableCell>Contract</TableCell><TableCell>Transfer</TableCell>
                    <TableCell align="right">Price</TableCell><TableCell align="right">Paid</TableCell>
                    <TableCell>Cancel status</TableCell><TableCell>Sales staff</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.rows.map((x) => (
                    <TableRow key={x.id} sx={x.cancelStatus ? { '& td': { color: 'text.secondary' } } : undefined}>
                      <TableCell>{day(x.bookDate)}</TableCell>
                      <TableCell>{x.project}</TableCell>
                      <TableCell>{[x.building, x.unit].filter(Boolean).join(' ')}{x.units > 1 ? ` (${x.units} units)` : ''}</TableCell>
                      <TableCell>{(x.agentName ?? '').replace(/\s*\(Agency\)$/i, '')}</TableCell>
                      <TableCell>{x.customerType}</TableCell>
                      <TableCell>{x.unitStatus}</TableCell>
                      <TableCell>{day(x.contractDate)}</TableCell>
                      <TableCell>{day(x.transferDate)}</TableCell>
                      <TableCell align="right">{money(x.price)}</TableCell>
                      <TableCell align="right">{money(x.paidAmount)}</TableCell>
                      <TableCell>{x.cancelStatus}</TableCell>
                      <TableCell>{x.saleStaff}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
