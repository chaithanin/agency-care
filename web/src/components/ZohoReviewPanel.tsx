import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, Link as MuiLink, Paper, Stack, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { confirmAction } from './confirm';
import { toast } from './toast';
import { formatDate } from '../utils/format';

/**
 * Zoho records the import would not decide alone (owner, 2026-11-26: "make the review screen for
 * the 28"): one email or phone matched several customers here, or the email and the phone pointed
 * at two different customers. A person decides: join it to ONE of those customers (blank fields
 * only are filled, as in the import), make it a new Online Lead, or skip it. Every decision is
 * kept with its import batch and in the audit log; a new lead belongs to the batch, so its Undo
 * covers it.
 */
interface Candidate {
  id: string; name: string; email: string | null; phone: string | null; mobile: string | null; leadType: string | null;
  source: string | null; status: string; dataSource: string | null; dataScope: string | null; createdAt: string;
  matchedBy: string[]; owners: string[];
}
interface Case {
  zohoId: string; missingInZoho: boolean;
  zoho: null | {
    module: string; name: string; email: string | null; fbEmail: string | null; phone: string | null; mobile: string | null;
    whatsapp: string | null; fbPhone: string | null; leadSource: string | null; leadStatus: string | null; owner: string | null; created: string | null;
  };
  candidates: Candidate[];
}

function Line({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return <Typography variant="body2"><Box component="span" sx={{ color: 'text.secondary', mr: 0.75 }}>{label}</Box>{value}</Typography>;
}

export default function ZohoReviewPanel({ canDecide }: { canDecide: boolean }) {
  const [data, setData] = useState<{ open: Case[]; decided: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError('');
    api.get<{ open: Case[]; decided: number }>('/integrations/zoho/review', { timeout: 120_000 })
      .then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  const decide = async (c: Case, action: 'link' | 'new' | 'skip', customer?: Candidate) => {
    const ok = await confirmAction({
      title: action === 'link' ? `Join to ${customer?.name ?? 'this customer'}?` : action === 'new' ? 'Create a new Online Lead?' : 'Skip this Zoho record?',
      message: action === 'link'
        ? 'The Zoho record is joined to this customer. Only fields that are blank on the customer are filled; nothing is overwritten and the owner does not change.'
        : action === 'new'
          ? 'A new Online Lead is created from the Zoho record, even though its email or phone is already on another customer here. It belongs to the import batch, so the batch Undo removes it.'
          : 'Nothing is created or changed. The decision is recorded and the case leaves this list.',
      confirmLabel: action === 'link' ? 'Join' : action === 'new' ? 'Create' : 'Skip',
    });
    if (!ok) return;
    setBusy(c.zohoId);
    try {
      await api.post(`/integrations/zoho/review/${encodeURIComponent(c.zohoId)}`, { action, customerId: customer?.id });
      toast.success(action === 'link' ? 'Joined' : action === 'new' ? 'Online Lead created' : 'Skipped');
      setData((d) => (d ? { open: d.open.filter((x) => x.zohoId !== c.zohoId), decided: d.decided + 1 } : d));
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" gap={1} mb={1}>
        <Typography fontWeight={700} sx={{ flex: 1 }}>Review — records the import could not decide</Typography>
        {data && <Chip size="small" color={data.open.length ? 'warning' : 'success'} label={`${data.open.length} open · ${data.decided} decided`} />}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        Each Zoho record below shares an email or phone with more than one customer here, so the import left it for a person.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      {!data && !error && <Stack direction="row" gap={1} alignItems="center"><CircularProgress size={18} /><Typography variant="caption">Reading Zoho…</Typography></Stack>}
      {data && !data.open.length && <Typography variant="body2" color="text.secondary">Nothing left to review.</Typography>}
      <Stack spacing={1.5}>
        {data?.open.map((c) => (
          <Paper key={c.zohoId} variant="outlined" sx={{ p: 1.5, opacity: busy === c.zohoId ? 0.5 : 1 }}>
            <Grid container spacing={1.5}>
              <Grid item xs={12} md={4}>
                <Typography variant="overline" color="text.secondary">Zoho {c.zoho?.module === 'Contacts' ? 'contact' : 'lead'}</Typography>
                {c.missingInZoho || !c.zoho ? (
                  <Typography variant="body2" color="error">No longer in Zoho ({c.zohoId}) — skip it.</Typography>
                ) : (
                  <>
                    <Typography fontWeight={700}>{c.zoho.name || '(no name)'}</Typography>
                    <Line label="Email" value={c.zoho.email} />
                    <Line label="FB email" value={c.zoho.fbEmail} />
                    <Line label="Phone" value={c.zoho.phone} />
                    <Line label="Mobile" value={c.zoho.mobile} />
                    <Line label="WhatsApp" value={c.zoho.whatsapp} />
                    <Line label="FB phone" value={c.zoho.fbPhone} />
                    <Line label="Source" value={c.zoho.leadSource} />
                    <Line label="Status" value={c.zoho.leadStatus} />
                    <Line label="Owner" value={c.zoho.owner} />
                    <Line label="Created" value={c.zoho.created ? formatDate(c.zoho.created) : null} />
                  </>
                )}
                {canDecide && (
                  <Stack direction="row" gap={1} mt={1} flexWrap="wrap">
                    {!c.missingInZoho && <Button size="small" variant="outlined" disabled={!!busy} onClick={() => decide(c, 'new')}>Create as new</Button>}
                    <Button size="small" disabled={!!busy} onClick={() => decide(c, 'skip')}>Skip</Button>
                  </Stack>
                )}
              </Grid>
              <Grid item xs={12} md={8}>
                <Typography variant="overline" color="text.secondary">Matching customers here ({c.candidates.length})</Typography>
                <Stack spacing={1}>
                  {c.candidates.map((k) => (
                    <Box key={k.id} sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
                        <MuiLink component={RouterLink} to={`/customers/${k.id}`} target="_blank" fontWeight={700} underline="hover">{k.name}</MuiLink>
                        {k.matchedBy.map((m) => <Chip key={m} size="small" color="info" variant="outlined" label={`same ${m}`} />)}
                        {k.dataSource === 'zoho_import' && <Chip size="small" variant="outlined" label="from Zoho" />}
                        {k.dataScope === 'legacy' && <Chip size="small" variant="outlined" label="legacy" />}
                        <Box sx={{ flex: 1 }} />
                        {canDecide && <Button size="small" variant="contained" disabled={!!busy} onClick={() => decide(c, 'link', k)}>Join to this</Button>}
                      </Stack>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {[k.email, k.phone, k.mobile].filter(Boolean).join(' · ') || 'no email or phone'} · {k.leadType ?? '—'} · {k.status}
                        {k.owners.length ? ` · ${k.owners.join(', ')}` : ' · unassigned'} · added {formatDate(k.createdAt)}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Grid>
            </Grid>
          </Paper>
        ))}
      </Stack>
    </Paper>
  );
}
