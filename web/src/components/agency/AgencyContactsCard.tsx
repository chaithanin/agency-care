import { useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, IconButton, Paper, Stack, Tooltip, Typography,
} from '@mui/material';
import PhoneIcon from '@mui/icons-material/Phone';
import EmailIcon from '@mui/icons-material/Email';
import { api, refusalMsg } from '../../api/client';
import { staffSalesSummary, type StaffSalesAnswer } from '../../utils/agencyStaffSales';

interface Staff {
  id: string; name: string; position?: string | null; phone?: string | null;
  email?: string | null; lineId?: string | null; photoUrl?: string | null;
  soldForUs?: boolean; isActive?: boolean; leftAt?: string | null;
}

const INITIALS = (n: string) => n.trim().slice(0, 2).toUpperCase();

/**
 * The people at the agency, beside the agency's own details — the question a salesperson
 * actually arrives with is "who do I call", not "what is the agency's main number".
 *
 * People who have left stay on the list, greyed and marked, because a name on an old visit
 * report has to still resolve to somebody.
 *
 * Each person carries their phone, e-mail and LINE as text as well as buttons, and the units they
 * sold with us (owner, 2026-12-10) - "Not recorded" when no deal names them.
 */
export default function AgencyContactsCard({ agencyId, onSeeAll }: { agencyId: string; onSeeAll?: () => void }) {
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sales, setSales] = useState<StaffSalesAnswer | null>(null);

  useEffect(() => {
    let alive = true;
    api.get<Staff[]>(`/agencies/${agencyId}/staff`)
      .then((r) => { if (alive) setRows(Array.isArray(r.data) ? r.data : []); })
      .catch((e) => { if (alive) { setRefusal(refusalMsg(e)); setRows([]); } });
    // Read apart from the people, so a failure here costs the sales line and nothing else.
    setSales(null);
    api.get<StaffSalesAnswer>(`/agencies/${agencyId}/staff-sales`)
      .then((r) => { if (alive) setSales(r.data ?? null); })
      .catch(() => { if (alive) setSales(null); });
    return () => { alive = false; };
  }, [agencyId]);

  if (!rows) return <Paper sx={{ p: 2 }}><Box sx={{ textAlign: 'center', py: 2 }}><CircularProgress size={22} /></Box></Paper>;
  if (refusal) return <Paper sx={{ p: 2 }}><Alert severity="info">{refusal}</Alert></Paper>;

  const active = rows.filter((s) => s.isActive !== false && !s.leftAt);
  const gone = rows.filter((s) => s.isActive === false || s.leftAt);
  const shown = [...active, ...gone];

  return (
    <Paper sx={{ p: 2 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>Contacts</Typography>
        <Typography variant="caption" color="text.secondary">
          {active.length} {active.length === 1 ? 'person' : 'people'}
        </Typography>
      </Stack>

      {!shown.length
        ? <Typography variant="body2" color="text.secondary">No one recorded at this agency yet.</Typography>
        : (
          <Stack spacing={1.2}>
            {shown.slice(0, 8).map((s) => {
              const left = s.isActive === false || !!s.leftAt;
              return (
                <Stack key={s.id} direction="row" spacing={1.2} alignItems="center" sx={{ opacity: left ? 0.55 : 1 }}>
                  <Avatar src={s.photoUrl || undefined} sx={{ width: 32, height: 32, fontSize: 13 }}>
                    {INITIALS(s.name || '?')}
                  </Avatar>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" spacing={0.6} alignItems="center" flexWrap="wrap">
                      <Typography variant="body2" fontWeight={600} noWrap>{s.name}</Typography>
                      {s.soldForUs && <Chip size="small" color="success" variant="outlined" label="Has sold for us" />}
                      {left && <Chip size="small" variant="outlined" label="Left" />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" noWrap display="block">
                      {s.position || '—'}{s.lineId ? ` · LINE ${s.lineId}` : ''}
                    </Typography>
                    {(s.phone || s.email) && (
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {[s.phone, s.email].filter(Boolean).join(' · ')}
                      </Typography>
                    )}
                    {(() => {
                      const sold = staffSalesSummary(sales, s.id);
                      if (!sold) return null;
                      return (
                        <Tooltip title={sold.lines.length ? sold.lines.join('\n') : (sales?.basis ?? '')}
                          componentsProps={{ tooltip: { sx: { whiteSpace: 'pre-line' } } }}>
                          <Typography variant="caption" display="block" noWrap
                            color={sold.recorded ? 'success.main' : 'text.disabled'} sx={{ fontStyle: sold.recorded ? undefined : 'italic' }}>
                            {sold.text}{sold.lines[0] ? ` · ${sold.lines[0]}` : ''}
                          </Typography>
                        </Tooltip>
                      );
                    })()}
                  </Box>
                  <Stack direction="row" spacing={0.3}>
                    <Tooltip title={s.phone || 'no phone'}>
                      <span>
                        <IconButton size="small" aria-label={`Call ${s.name}`} disabled={!s.phone}
                          component="a" href={s.phone ? `tel:${s.phone}` : undefined}>
                          <PhoneIcon fontSize="small" color={s.phone ? 'primary' : 'disabled'} />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title={s.email || 'no email'}>
                      <span>
                        <IconButton size="small" aria-label={`Email ${s.name}`} disabled={!s.email}
                          component="a" href={s.email ? `mailto:${s.email}` : undefined}>
                          <EmailIcon fontSize="small" color={s.email ? 'primary' : 'disabled'} />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </Stack>
                </Stack>
              );
            })}
            {shown.length > 8 && onSeeAll && (
              <Button size="small" onClick={onSeeAll}>See all {shown.length}</Button>
            )}
          </Stack>
        )}
    </Paper>
  );
}
