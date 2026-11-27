import { useEffect, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { api } from '../api/client';
import { formatDateTime } from '../utils/format';

/**
 * The customer's latest "Contacted" entries (Online Sale phase 1, 2026-11-27) — how, what was said,
 * by whom and when. Without this list a note typed in the Contacted dialog was saved and never seen.
 */
const LABEL: Record<string, string> = {
  call: 'Phone call', line: 'LINE', whatsapp: 'WhatsApp', email: 'Email', sms: 'SMS', meeting: 'Meeting', note: 'Note',
};
interface Rec { id: string; data: { method?: string; note?: string | null }; createdAt: string; createdByName: string | null }

export default function ContactLogList({ customerId, reloadKey = 0, limit = 5 }: { customerId: string; reloadKey?: number; limit?: number }) {
  const [rows, setRows] = useState<Rec[] | null>(null);
  useEffect(() => {
    api.get<Rec[]>(`/customer-leads/${customerId}/records`, { params: { kind: 'contact_log' } })
      .then((r) => setRows(r.data ?? [])).catch(() => setRows([]));
  }, [customerId, reloadKey]);
  if (!rows?.length) return null;
  return (
    <Box mt={1}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>Latest contacts</Typography>
      <Stack spacing={0.5} mt={0.5}>
        {rows.slice(0, limit).map((r) => (
          <Box key={r.id}>
            <Typography variant="body2">
              <strong>{LABEL[r.data?.method ?? ''] ?? r.data?.method ?? 'Contact'}</strong>
              {r.data?.note ? ` — ${r.data.note}` : ''}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {formatDateTime(r.createdAt)}{r.createdByName ? ` · ${r.createdByName}` : ''}
            </Typography>
          </Box>
        ))}
      </Stack>
      {rows.length > limit && <Typography variant="caption" color="text.secondary">and {rows.length - limit} earlier</Typography>}
    </Box>
  );
}
