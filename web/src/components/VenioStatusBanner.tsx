import { useEffect, useState } from 'react';
import { Alert, AlertTitle, Box } from '@mui/material';
import { api } from '../api/client';

interface Status { configured: boolean; missing: string[]; message: string }

/**
 * Says once, at the top, that Venio has no credentials — instead of letting each tab below
 * fail on its own and leaving the reader to guess whether the fault is ours.
 *
 * It renders nothing when Venio is connected, and nothing if the check itself cannot be
 * reached: a banner that appears because of a network blip would be its own false alarm.
 */
export default function VenioStatusBanner() {
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    let alive = true;
    api.get<Status>('/venio/status')
      .then((r) => { if (alive) setStatus(r.data); })
      .catch(() => { if (alive) setStatus(null); });
    return () => { alive = false; };
  }, []);

  if (!status || status.configured) return null;

  return (
    <Box sx={{ mb: 2 }}>
      <Alert severity="warning">
        <AlertTitle>Venio is not connected</AlertTitle>
        {status.message}
        {!!status.missing?.length && (
          <Box component="div" sx={{ mt: 0.5, fontSize: 13, opacity: 0.85 }}>
            Not set on the server: {status.missing.join(', ')}
          </Box>
        )}
      </Alert>
    </Box>
  );
}
