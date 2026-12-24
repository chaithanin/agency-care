import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, AlertTitle, Box, Button, Chip, CircularProgress, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import LoadError from '../components/LoadError';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import { formatDateTime } from '../utils/format';
import { usePageState } from '../hooks/usePageState';

/**
 * Marketing Center → Meta Leads (2026-11-26, Meta Ads Management Center phase 2).
 *
 * Every Lead Ads lead from an enabled Page, as it arrived, and what it became: a new Online Lead
 * (unassigned), or a join to the customer it already was. Nobody is messaged by any of this.
 *
 * Since 2026-12-08 it also says when a Page has not been fully read for hours: for eleven days Meta
 * refused two Pages in nearly every run ("too many calls") and this page looked healthy throughout.
 */
interface Row {
  id: string; leadgenId: string; createdAt: string; leadCreatedAt: string | null; receivedVia: string; outcome: string;
  error: string | null; platform: string | null; organic: boolean; formName: string | null; campaignName: string | null;
  adName: string | null; customer: { id: string; name: string | null; assigned: boolean } | null; candidates: string[];
}
interface PageReading {
  id: string; name: string; state: 'ok' | 'waiting' | 'late' | 'new'; unreadSince: string | null;
  forms: number; lateForms: number; retryAt: string | null; error: string | null;
}
interface ListResult { days: number; reading: 'on' | 'off' | 'not_connected'; pages: PageReading[]; counts: Record<string, number>; rows: Row[] }
interface ReadResult { pages: number; forms: number; read: number; created: number; linked: number; duplicates: number; already: number; errors: number; waiting: number; left: number; warnings: string[] }

const OUTCOME: Record<string, { label: string; color: 'success' | 'info' | 'warning' | 'error' | 'default' }> = {
  new: { label: 'New Online Lead', color: 'success' },
  link_email: { label: 'Joined (same email)', color: 'info' },
  link_phone: { label: 'Joined (same phone)', color: 'info' },
  possible_duplicate: { label: 'New — possible duplicate', color: 'warning' },
  already_imported: { label: 'Already here', color: 'default' },
  error: { label: 'Not taken in', color: 'error' },
  pending: { label: 'Arriving', color: 'default' },
};

/** Is every enabled Page being read? One quiet line when it is, a warning naming the Pages when not. */
function PagesReadNotice({ data }: { data: ListResult }) {
  if (data.reading !== 'on') {
    return (
      <Alert severity="warning" sx={{ mb: 2 }}>
        {data.reading === 'off' ? 'Reading Meta leads is switched off on the server, so new leads do not arrive here.' : 'Meta is not connected, so new leads do not arrive here. Connect it on Settings → Meta.'}
      </Alert>
    );
  }
  if (!data.pages.length) return null;
  const late = data.pages.filter((p) => p.state === 'late');
  const soon = data.pages.filter((p) => p.state === 'waiting' || p.state === 'new');
  return (
    <>
      {!!late.length && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <AlertTitle>{late.length === 1 ? '1 Page has' : `${late.length} Pages have`} not been fully read — leads may be missing here</AlertTitle>
          <Stack component="ul" gap={1} sx={{ m: 0, pl: 2.5 }}>
            {late.map((p) => (
              <li key={p.id}>
                <b>{p.name}</b>: leads since {formatDateTime(p.unreadSince)} may be missing{p.lateForms ? ` (${p.lateForms} of ${p.forms} forms waiting)` : ''}.
                {p.retryAt ? ` Meta’s call limit was reached; next try ${formatDateTime(p.retryAt)}.` : ' The next try is within 15 minutes.'}
                {p.error && !p.retryAt && <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>{p.error}</Typography>}
              </li>
            ))}
          </Stack>
          <Typography variant="body2" mt={1}>They are read from where the last read stopped once Meta answers. Until then, see the leads in Meta Business Suite.</Typography>
        </Alert>
      )}
      <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
        {data.pages.length - late.length - soon.length} of {data.pages.length} Page(s) up to date
        {soon.map((p) => (p.retryAt ? ` · ${p.name}: next read ${formatDateTime(p.retryAt)} (Meta’s call limit)` : ` · ${p.name}: first read within 15 minutes`)).join('')}
      </Typography>
    </>
  );
}

export default function MetaLeadsPage() {
  const { user } = useAuth();
  const isAdmin = can(user, ['admin', 'super_admin']);
  const [days, setDays] = usePageState('metaLeads.days', 30, { url: 'days' });
  const [outcome, setOutcome] = usePageState('metaLeads.outcome', 'all', { url: 'outcome' });
  const [data, setData] = useState<ListResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<ListResult>('/integrations/meta/leads', { params: { days, outcome } }).then((r) => setData(r.data)).catch((e) => setError(errMsg(e)));
  }, [days, outcome]);
  useEffect(load, [load]);

  const readNow = async (back?: number) => {
    if (back) {
      const ok = await confirmAction({
        title: `Read the last ${back} days of leads?`,
        message: 'Leads from the enabled Pages’ forms are taken in: new people become unassigned Online Leads, known ones join their customer. A lead already here is not taken twice. Nobody is messaged.',
        confirmLabel: 'Read leads',
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await api.post<ReadResult>('/integrations/meta/leads/read', { days: back }, { timeout: 280_000 });
      const d = r.data;
      toast.success(`Read ${d.read} lead(s) from ${d.forms} form(s): ${d.created} new, ${d.linked} joined, ${d.already} already here${d.errors ? `, ${d.errors} not taken in` : ''}${d.left ? `. ${d.left} form(s) are left for the next runs` : ''}`);
      if (d.warnings.length) toast.error(d.warnings.join(' · '));
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} mb={0.5}>
        <Typography variant="h5" fontWeight={700} sx={{ flex: 1 }}>Meta Leads</Typography>
        {isAdmin && (
          <Stack direction="row" gap={1}>
            <Button size="small" variant="outlined" disabled={busy} onClick={() => readNow()}>{busy ? 'Reading…' : 'Read new leads now'}</Button>
            <Button size="small" disabled={busy} onClick={() => readNow(90)}>Read the last 90 days</Button>
          </Stack>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" mb={2}>
        Lead Ads leads from the Pages enabled on <Link component={RouterLink} to="/settings/integrations/meta">Settings → Meta</Link>. Forms in use are read every 15 minutes, quiet ones a few times a day.
        New people become unassigned Online Leads; people already here join their customer. Nobody is messaged.
      </Typography>

      {data && <PagesReadNotice data={data} />}

      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} mb={2} flexWrap="wrap">
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
          {[7, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
        </ToggleButtonGroup>
        <Stack direction="row" gap={0.5} flexWrap="wrap">
          <Chip size="small" label={`All${data ? ` (${total})` : ''}`} color={outcome === 'all' ? 'primary' : 'default'} onClick={() => setOutcome('all')} />
          {Object.entries(OUTCOME).filter(([k]) => k !== 'pending').map(([k, v]) => (
            <Chip key={k} size="small" label={`${v.label}${data?.counts[k] ? ` (${data.counts[k]})` : ''}`} color={outcome === k ? 'primary' : 'default'} onClick={() => setOutcome(k)} />
          ))}
        </Stack>
      </Stack>

      {error && <LoadError what="the Meta leads" error={error} onRetry={load} />}
      {!data && !error && <CircularProgress size={24} />}
      {data && !data.rows.length && (
        <Alert severity="info">No leads in this window. Leads arrive once a Page is enabled on Settings → Meta and the token has leads_retrieval.</Alert>
      )}
      {data && !!data.rows.length && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Filled in</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>What happened</TableCell>
                <TableCell>Form · campaign · ad</TableCell>
                <TableCell>From</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.rows.map((r) => {
                const o = OUTCOME[r.outcome] ?? { label: r.outcome, color: 'default' as const };
                return (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.leadCreatedAt ?? r.createdAt)}</TableCell>
                    <TableCell sx={{ minWidth: 160 }}>
                      {r.customer
                        ? <Link component={RouterLink} to={`/customers/${r.customer.id}`} fontWeight={600}>{r.customer.name ?? 'Customer'}</Link>
                        : '—'}
                      {r.customer && <Typography variant="caption" color="text.secondary" display="block">{r.customer.assigned ? 'assigned' : 'unassigned'}</Typography>}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" color={o.color} label={o.label} />
                      {r.outcome === 'possible_duplicate' && <Typography variant="caption" color="text.secondary" display="block">{r.candidates.length} customer(s) share its email or phone</Typography>}
                      {r.error && <Typography variant="caption" color="error" display="block">{r.error}</Typography>}
                    </TableCell>
                    <TableCell sx={{ minWidth: 220, fontSize: 13 }}>
                      {[r.formName, r.campaignName, r.adName].filter(Boolean).join(' · ') || '—'}
                      {r.organic && <Typography variant="caption" color="text.secondary" display="block">organic (not from an ad)</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 13 }}>{r.platform === 'instagram' ? 'Instagram' : 'Facebook'} · {r.receivedVia === 'webhook' ? 'instant' : 'read'}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}
