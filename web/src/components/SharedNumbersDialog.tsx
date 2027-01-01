import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Table, TableHead, TableRow, TableCell, TableBody,
  Typography, Chip, Stack, Link as MuiLink,
} from '@mui/material';
import { Link } from 'react-router-dom';
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded';
import { formatDateTime } from '../utils/format';
import { businessToday } from '../utils/today';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Numbers on more than one agency (owner, 2026-11-19). A call is linked to an agency only when ONE
 * agency has its number; these numbers are on two or more, so their calls stay unlinked. Leave each
 * number on the right agency (remove it from the others) and the next hourly sync links the calls.
 */
export interface SharedNumberRow {
  number: string;
  key: string;
  agencies: { agencyId: string; name: string; code: string | null; fields: string[] }[];
  calls: number;
  lastCallAt: string | null;
}

/** Where on an agency the number is written - what the person fixing it opens. */
export const FIELD_LABEL: Record<string, string> = {
  agency_phone: 'Agency phone',
  agency_whatsapp: 'Agency WhatsApp',
  staff_phone: 'Agency staff',
  deal_agent_phone: 'Deal - agent phone',
  holding_agent_phone: 'Held unit - agent phone',
  promotion_contact_phone: 'Promotion contact',
};

export default function SharedNumbersDialog({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: SharedNumberRow[] }) {
  const waiting = rows.reduce((n, r) => n + r.calls, 0);

  const exportCsv = () => {
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Number', 'Unlinked calls', 'Last call', 'Agency', 'Agency code', 'Written in'];
    const lines = rows.flatMap((r) => r.agencies.map((a) => [
      r.number, r.calls, r.lastCallAt ? formatDateTime(r.lastCallAt) : '', a.name, a.code ?? '',
      a.fields.map((f) => FIELD_LABEL[f] ?? f).join('; '),
    ].map(esc).join(',')));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const el = document.createElement('a');
    el.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    el.download = `shared-agency-numbers-${businessToday()}.csv`;
    el.click(); URL.revokeObjectURL(el.href);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Numbers on more than one agency</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {rows.length.toLocaleString()} {rows.length === 1 ? 'number is' : 'numbers are'} written on two or more agencies, so
          {' '}{waiting.toLocaleString()} {waiting === 1 ? 'call is' : 'calls are'} not linked to any of them - the system does not guess.
          Keep each number only on the agency it belongs to; the next hourly sync then links its calls.
        </Typography>
        <Table size="small" sx={{ minWidth: 760 }}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Number</TableCell>
              <TableCell align="right">Unlinked calls</TableCell>
              <TableCell>Last call</TableCell>
              <TableCell>Agencies with this number - and where it is written</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} sx={{ verticalAlign: 'top' }}>
                <TableCell sx={{ whiteSpace: 'nowrap', fontFamily: 'monospace' }}>{r.number}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{r.calls.toLocaleString()}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', color: 'text.secondary' }}>{r.lastCallAt ? formatDateTime(r.lastCallAt) : '-'}</TableCell>
                <TableCell>
                  <Stack spacing={0.5}>
                    {r.agencies.map((a) => (
                      <Stack key={a.agencyId} direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                        <MuiLink component={Link} to={`/agencies/${a.agencyId}`} target="_blank" rel="noopener" fontWeight={600}>
                          {a.name}{a.code ? ` (${a.code})` : ''}
                        </MuiLink>
                        {a.fields.map((f) => <Chip key={f} size="small" variant="outlined" label={FIELD_LABEL[f] ?? f} />)}
                      </Stack>
                    ))}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
      <DialogActions>
        <ExportOnly><Button startIcon={<FileDownloadRoundedIcon />} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button></ExportOnly>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
