import { Link as RouterLink } from 'react-router-dom';
import { useState } from 'react';
import { Box, Link, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { usePagination } from '../../hooks/usePagination';
import { formatDate } from '../../utils/format';
import { phoneCards } from '../../utils/phoneCards';
import { statusLabel } from '../../utils/status';
import { stickyTools } from '../../utils/stickyTools';
import { byTier, tierCounts, tierLabel } from '../../utils/agencyTier';
import { RowNoCell, RowNoHead } from '../RowNo';
import SearchField, { NoMatchRow, useTextFilter } from '../SearchField';
import TablePager from '../TablePager';

export interface AgencyListRow {
  /** Null when the assignment points at an agency that is gone. */
  id: string | null;
  key?: string;
  code: string; name: string; level: string | null; zone: string | null; province: string | null; status: string | null;
  /** platinum | gold | silver | bronze | new. Only the Dashboard's two agency lists send it (owner, 2026-12-15). */
  tier?: string | null;
  lastVisitAt: string | null;
  /** Who looks after it; a list of one seller has the day it was assigned instead. */
  sellers?: string[];
  assignedAt?: string;
}

const where = (a: AgencyListRow) => [a.zone, a.province].filter(Boolean).join(' · ');
const lastVisit = (a: AgencyListRow) => (a.lastVisitAt ? formatDate(a.lastVisitAt) : 'Never visited');
const fields = (a: AgencyListRow) => [
  a.code, a.name, a.level, a.tier && tierLabel(a.tier), where(a), a.status && statusLabel(a.status), lastVisit(a), ...(a.sellers ?? []),
  a.sellers && !a.sellers.length ? 'nobody assigned' : null, a.assignedAt && formatDate(a.assignedAt),
];

/** A phone has no column heads, and two bare dates say nothing. */
const PhoneWord = ({ children }: { children: string }) => <Box component="span" sx={{ display: { sm: 'none' }, color: 'text.secondary' }}>{children} </Box>;

/** The agencies behind a figure: each opens its own page (2026-12-08: "agency when we click it need to take us to the information"). */
export default function AgencyTable({ rows, empty }: { rows: AgencyListRow[]; empty: string }) {
  const { query, setQuery, filter, active } = useTextFilter<AgencyListRow>(fields);
  // '' = every Tier; otherwise a key of tierCounts (utils/agencyTier.ts)
  const [tier, setTier] = useState('');
  // only the Dashboard's agency lists send a Tier; a seller's own list does not, and gets no filter
  const hasTier = rows.some((r) => r.tier !== undefined);
  const searched = filter(rows);
  // the counts follow the search, so each one is what choosing it would show
  const tiers = hasTier ? tierCounts(searched) : [];
  const shown = hasTier ? byTier(searched, tier) : searched;
  const pg = usePagination(shown, 'dashboard.agencies');
  const bySeller = rows.some((r) => r.assignedAt);
  const narrowed = active || (hasTier && !!tier);
  return (
    <>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" sx={stickyTools}>
        <SearchField value={query} onChange={setQuery} width="min(340px, 100%)" placeholder={bySeller ? 'Search agency, code or zone' : 'Search agency, code, zone or seller'} />
        {hasTier && (
          <TextField select size="small" label="Tier" value={tier} onChange={(e) => setTier(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">All tiers ({searched.length})</MenuItem>
            {tiers.map((t) => <MenuItem key={t.key} value={t.key}>{t.label} ({t.count})</MenuItem>)}
            {/* a Tier chosen before a search left it with no agency stays chosen, and says so */}
            {tier && !tiers.some((t) => t.key === tier) && <MenuItem value={tier}>{tierLabel(tier)} (0)</MenuItem>}
          </TextField>
        )}
        {narrowed && <Typography variant="body2" color="text.secondary" role="status">{shown.length} of {rows.length}</Typography>}
      </Stack>
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={(t) => ({ minWidth: 700, [t.breakpoints.down('sm')]: phoneCards(2, 6) })}>
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
            <RowNoHead /><TableCell>Agency</TableCell><TableCell>{hasTier ? 'Level · Tier' : 'Level'}</TableCell><TableCell>Zone</TableCell>
            <TableCell>Last visit</TableCell><TableCell>{bySeller ? 'Assigned' : 'Seller'}</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {pg.pageRows.map((a, i) => (
              <TableRow key={a.key ?? a.id ?? i} hover>
                <RowNoCell n={pg.pager.page * pg.pager.rowsPerPage + i + 1} />
                <TableCell>
                  {a.id ? <Link component={RouterLink} to={`/agencies/${a.id}`} underline="hover">{a.name || a.code}</Link> : (a.name || a.code || '—')}
                  <Typography variant="body2" color="text.secondary">
                    {[a.code, a.status && a.status !== 'active' ? statusLabel(a.status) : ''].filter(Boolean).join(' · ')}
                  </Typography>
                </TableCell>
                <TableCell>{hasTier ? [a.level ?? '—', tierLabel(a.tier)].join(' · ') : a.level ?? '—'}</TableCell>
                <TableCell>{where(a) || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{a.lastVisitAt && <PhoneWord>Last visit</PhoneWord>}{lastVisit(a)}</TableCell>
                <TableCell>{bySeller && <PhoneWord>Assigned</PhoneWord>}{bySeller ? formatDate(a.assignedAt) : a.sellers?.join(', ') || 'Nobody assigned'}</TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={6} align="center" sx={{ color: 'text.secondary', py: 3 }}>{empty}</TableCell></TableRow>}
            {!!rows.length && !shown.length && (
              <NoMatchRow query={[query, tier ? `Tier ${tierLabel(tier)}` : ''].filter(Boolean).join(' · ')} cols={6} what="agency"
                onClear={() => { setQuery(''); setTier(''); }} />
            )}
          </TableBody>
        </Table>
      </Box>
      <TablePager {...pg.pager} />
    </>
  );
}
