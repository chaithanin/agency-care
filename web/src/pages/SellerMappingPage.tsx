import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Avatar, Box, Button, Chip, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import RefreshIcon from '@mui/icons-material/Refresh';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { formatDate, formatMoney } from '../utils/format';

/**
 * Mapping imported seller names to our own people (owner, 2026-10-16).
 *
 * Sales come in from Venio and from spreadsheets with the seller written as free text. The import
 * matches what it can; anything left lands with no seller and its money sits in the sales report
 * under nobody. This page is where an administrator finishes the job — and the list is sorted by
 * money, because that is the order in which being wrong costs something.
 *
 * Three things are deliberate:
 *   · the reason a name is waiting is printed beside it. "No account matches this name" and "more
 *     than one of our people share this name" need different actions, and a bare empty dropdown
 *     teaches nobody which;
 *   · "Not a seller" is a real answer. Walk-in, Admin and an agency's own staff are never going to
 *     match, and without it the list can never reach zero, which is how a work list gets ignored;
 *   · mapping a name attributes the deals that already carry it. The server only fills blanks — a
 *     deal somebody assigned by hand is never reassigned by a mapping.
 */

interface Unmatched {
  name: string; key: string; deals: number; value: number;
  how: string; candidates: string[]; candidateNames: string[]; lastSeen: string | null;
}

interface Link {
  id: string; key: string; sourceName: string;
  userId: string | null; userName: string | null;
  ignored: boolean; note: string | null; updatedAt: string;
}

interface Person { id: string; name: string; role?: string | null }

interface Board {
  unmatched: Unmatched[];
  links: Link[];
  people: Person[];
  totals: { names: number; deals: number; value: number };
}

const REASON: Record<string, string> = {
  ambiguous: 'More than one of our people share this name — pick the right one',
  unknown: 'No account matches this name',
};

export default function SellerMappingPage() {
  const { user } = useAuth();
  const photos = useStaffPhotos();
  // The permanent role, like the server: RolesGuard lets a manager through every @Roles list, so
  // the page must not offer a control the server will refuse.
  // The same list as the api's SELLER_LINK_ROLES, and checked there too: this only decides what
  // the page offers. A manager is included because the Settings card is already shown to one.
  const isAdmin = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');

  const [board, setBoard] = useState<Board | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    setLoadErr('');
    api.get<Board>('/deals/seller-links')
      .then((r) => setBoard(r.data))
      .catch((e) => { setBoard(null); setLoadErr(errMsg(e)); });
  }, []);
  useEffect(load, [load]);

  const save = async (name: string, userId?: string, ignored = false) => {
    setBusy(name);
    try {
      const { data } = await api.post<{ applied: number }>('/deals/seller-links', { name, userId, ignored });
      toast.success(ignored
        ? `“${name}” marked as not a seller`
        : `“${name}” mapped — ${data?.applied ?? 0} deal${data?.applied === 1 ? '' : 's'} attributed`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };

  const remove = async (l: Link) => {
    setBusy(l.id);
    try {
      await api.delete(`/deals/seller-links/${l.id}`);
      toast.success(`Mapping for “${l.sourceName}” removed — the deals it attributed keep their seller`);
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };

  if (!isAdmin) {
    return (
      <Box>
        <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Imported seller names' }]} />
        <Alert severity="warning">
          Only an administrator, super admin or manager can map an imported seller name.
          Attribution decides whose sales figure a deal lands in.
        </Alert>
      </Box>
    );
  }

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Imported seller names' }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <SwapHorizIcon color="primary" />
        <Box>
          <Typography variant="h5" fontWeight={800}>Imported seller names</Typography>
          <Typography variant="body2" color="text.secondary">
            Sales imported from Venio or a spreadsheet carry the seller as text. Map the ones that
            did not match, so their sales count under the right person.
          </Typography>
        </Box>
        <Box flexGrow={1} />
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
      </Stack>

      {board && board.totals.names > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <b>{board.totals.names}</b> name{board.totals.names === 1 ? '' : 's'} not mapped ·{' '}
          <b>{board.totals.deals}</b> deal{board.totals.deals === 1 ? '' : 's'} ·{' '}
          <b>{formatMoney(board.totals.value)}</b> of sales sitting under nobody.
        </Alert>
      )}

      {loadErr ? (
        <LoadError what="imported seller names" error={loadErr} onRetry={load} />
      ) : !board ? (
        <Paper sx={{ borderRadius: 3 }}><Table size="small"><TableBody><TableSkeleton rows={4} cols={5} /></TableBody></Table></Paper>
      ) : board.unmatched.length === 0 ? (
        <Paper sx={{ borderRadius: 3, mb: 3 }}>
          <EmptyState
            title="Every imported name is accounted for"
            message="Nothing is waiting. A name will appear here the next time an import brings one that does not match an account."
          />
        </Paper>
      ) : (
        <Paper sx={{ borderRadius: 3, mb: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Name in the import', 'Deals', 'Value', 'Last seen', 'Why it is waiting', 'Map to', ''].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {board.unmatched.map((u) => (
                <TableRow key={u.key} hover>
                  <TableCell sx={{ fontWeight: 700 }}>{u.name}</TableCell>
                  <TableCell align="right">{u.deals}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatMoney(u.value)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{u.lastSeen ? formatDate(u.lastSeen) : '—'}</TableCell>
                  <TableCell>
                    <Typography variant="caption">{REASON[u.how] ?? u.how}</Typography>
                    {u.candidateNames.length > 1 && (
                      <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
                        {/* candidateNames[i] names candidates[i], a USER id (seller-link.service `candidates()` reads db.user). */}
                        {u.candidateNames.map((n, i) => (
                          <Chip key={u.candidates[i] ?? n} size="small" label={n} variant="outlined"
                            avatar={<Avatar src={staffPhotoFor(photos, { userId: u.candidates[i], name: n })} alt="">{initialsOf(n)}</Avatar>} />
                        ))}
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 200 }}>
                    <TextField select size="small" fullWidth value={pick[u.key] ?? ''}
                      onChange={(e) => setPick((p) => ({ ...p, [u.key]: e.target.value }))}>
                      <MenuItem value="">Choose a person…</MenuItem>
                      {board.people.map((p) => (
                        <MenuItem key={p.id} value={p.id}>{p.name}{p.role ? ` · ${p.role}` : ''}</MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" variant="contained" disabled={!pick[u.key] || busy === u.name}
                      onClick={() => save(u.name, pick[u.key])}>
                      Map
                    </Button>
                    <Tooltip title="This is not one of our sellers — Walk-in, Admin, an agency's own staff">
                      <Button size="small" sx={{ ml: 0.5 }} disabled={busy === u.name}
                        onClick={() => save(u.name, undefined, true)}>
                        Not a seller
                      </Button>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Typography variant="subtitle2" fontWeight={800} mb={1}>Mappings already made</Typography>
      {board && board.links.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          None yet. A mapping made here is kept for ever and is never overwritten by a later import.
        </Typography>
      ) : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Name in the import', 'Mapped to', 'When', ''].map((h) => (
                  <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {(board?.links ?? []).map((l) => (
                <TableRow key={l.id} hover>
                  <TableCell sx={{ fontWeight: 700 }}>{l.sourceName}</TableCell>
                  <TableCell>
                    {/* SellerNameLink.userId is a USER id (seller-link.service names it from db.user);
                        the server sends the id back as the name when the user is gone. */}
                    {l.ignored
                      ? <Chip size="small" label="Not a seller" />
                      : l.userId && l.userName && l.userName !== l.userId
                        ? <StaffName name={l.userName} userId={l.userId} />
                        : l.userName ?? l.userId ?? '—'}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(l.updatedAt)}</TableCell>
                  <TableCell>
                    <Tooltip title="Remove this mapping. Deals it already attributed keep their seller.">
                      <IconButton size="small" aria-label={`Remove the mapping for ${l.sourceName}`}
                        disabled={busy === l.id} onClick={() => remove(l)}>
                        <LinkOffIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Mapping a name attributes the deals that already carry it, and future imports follow it. Only
        deals with no seller are filled — one that somebody assigned by hand is never reassigned.
      </Typography>
    </Box>
  );
}
