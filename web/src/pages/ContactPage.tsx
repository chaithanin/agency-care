import { useEffect, useState } from 'react';
import {
  Box, Paper, Stack, Typography, Avatar, Table, TableHead, TableRow, TableCell, TableBody,
  TextField, InputAdornment, Button, IconButton, Chip, Dialog, DialogTitle,
  DialogContent, DialogActions, Autocomplete, FormControlLabel, Switch, useMediaQuery, Alert,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import PhoneIcon from '@mui/icons-material/Phone';
import SmartphoneIcon from '@mui/icons-material/Smartphone';
import EmailIcon from '@mui/icons-material/Email';
import AddIcon from '@mui/icons-material/Add';
import ContactsIcon from '@mui/icons-material/Contacts';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';

interface Contact {
  id: string; customerLeadId: string; name: string; position: string; phone: string; mobile: string;
  email: string; birthdate: string; tags: string[]; company: string; updatedAt: string;
}
interface Company { id: string; name: string }
const EMPTY_CONTACT = { company: null, name: '', nameEn: '', position: '', birthdate: '', phone: '', mobile: '', email: '', social: '', tags: [] as string[], enabled: true };

function relTime(d?: string) {
  if (!d) return '';
  const days = Math.round((Date.now() - new Date(d).getTime()) / 86400000);
  if (days < 1) return 'today'; if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.round(days / 7)} weeks ago`; if (days < 365) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

export default function ContactPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = usePageState('contacts.q', '', { url: 'q' });
  const [selected, setSelected] = useState<Contact | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [form, setForm] = useState<any>({ ...EMPTY_CONTACT });

  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const load = () => {
    setLoading(true); setLoadError('');
    api.get<Contact[]>('/customer-leads/all-contacts', { params: { search } })
      .then((r) => setRows(r.data ?? [])).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  };
  const pg = usePagination(rows, 'contacts');
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); /* eslint-disable-next-line */ }, [search]);

  const searchCompanies = (q: string) => {
    api.get<{ items: any[] }>('/customer-leads', { params: { search: q, limit: 20 } })
      .then((r) => setCompanies((r.data.items ?? []).map((c) => ({ id: c.id, name: c.name })))).catch(() => {});
  };
  useEffect(() => { searchCompanies(''); }, []);

  const save = async () => {
    if (!form.company || !form.name.trim() || saving) return;
    setSaving(true); setSaveError('');
    try {
      await api.post(`/customer-leads/${form.company.id}/records`, {
        kind: 'contact',
        data: { name: form.name, nameEn: form.nameEn, position: form.position, birthdate: form.birthdate, phone: form.phone, mobile: form.mobile, email: form.email, social: form.social, tags: form.tags, enabled: form.enabled },
      });
      setFormOpen(false);
      setForm({ ...EMPTY_CONTACT });
      load();
    } catch (e) {
      setSaveError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };
  const openCreate = () => { setSaveError(''); setFormOpen(true); };

  return (
    <Box sx={{ display: 'flex', gap: 2 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
          <Stack direction="row" alignItems="center" spacing={1}><ContactsIcon color="primary" /><Typography variant="h5" fontWeight={800}>Contact</Typography></Stack>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Create Contact</Button>
        </Stack>
        <Paper sx={{ p: 1.5, mb: 2 }}>
          <TextField size="small" placeholder="Search — name/company/phone/email" value={search} onChange={(e) => setSearch(e.target.value)}
            fullWidth InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
        </Paper>
        <Paper sx={{ overflowX: 'auto' }}>
          {loadError ? <Box sx={{ px: 2, py: 0.5 }}><LoadError what="contacts" error={loadError} onRetry={load} /></Box>
            : loading ? (isMobile ? <ListSkeleton rows={5} /> : <Table size="small"><TableBody><TableSkeleton cols={5} rows={6} /></TableBody></Table>)
            : rows.length === 0 ? (
              search.trim()
                ? <EmptyState icon={<ContactsIcon />} title="No matching contacts" message="Nothing matches this search. Try a different name, company, phone or email." />
                : <EmptyState icon={<ContactsIcon />} title="No contacts yet" message="Create a contact and link it to a company." createLabel="Create Contact" onCreate={openCreate} />
            )
            : isMobile ? (
              <Stack spacing={1} sx={{ p: 1 }}>
                {pg.pageRows.map((c) => (
                  <Paper key={c.id} variant="outlined" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => setSelected(c)}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                        <Avatar sx={{ width: 30, height: 30, fontSize: 12 }}>{c.name.slice(0, 2).toUpperCase()}</Avatar>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600} noWrap>{c.name || '(no name)'}</Typography>
                          {c.position && <Typography variant="caption" color="text.secondary">{c.position}</Typography>}
                        </Box>
                      </Stack>
                      <Stack direction="row" spacing={0.3} onClick={(e) => e.stopPropagation()}>
                        <IconButton size="small" aria-label={`Call ${c.name || 'contact'}`} title="Call" disabled={!c.phone} onClick={() => c.phone && (window.location.href = `tel:${c.phone}`)}><PhoneIcon sx={{ fontSize: 15 }} color={c.phone ? 'primary' : 'disabled'} /></IconButton>
                        <IconButton size="small" aria-label={`Text ${c.name || 'contact'}`} title="Send SMS" disabled={!c.mobile} onClick={() => c.mobile && (window.location.href = `sms:${c.mobile}`)}><SmartphoneIcon sx={{ fontSize: 15 }} color={c.mobile ? 'primary' : 'disabled'} /></IconButton>
                        <IconButton size="small" aria-label={`Email ${c.name || 'contact'}`} title="Send email" disabled={!c.email} onClick={() => c.email && (window.location.href = `mailto:${c.email}`)}><EmailIcon sx={{ fontSize: 15 }} color={c.email ? 'primary' : 'disabled'} /></IconButton>
                      </Stack>
                    </Stack>
                    <Stack spacing={0.5} sx={{ mt: 1 }}>
                      <Typography variant="caption"><b>Company:</b> {c.company}</Typography>
                      <Typography variant="caption"><b>Last Updated:</b> {relTime(c.updatedAt)}</Typography>
                      {(c.tags ?? []).length > 0 && (
                        <Stack direction="row" spacing={0.3} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography variant="caption"><b>Tags:</b></Typography>
                          {(c.tags ?? []).slice(0, 2).map((t) => <Chip key={t} size="small" label={t} />)}
                        </Stack>
                      )}
                    </Stack>
                  </Paper>
                ))}
                <TablePager {...pg.pager} />
              </Stack>
            ) : (
              <>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, fontSize: 12 } }}>
                  <TableCell>Name</TableCell><TableCell>Contact</TableCell><TableCell>Tags</TableCell><TableCell>Company</TableCell><TableCell>Last Updated</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {pg.pageRows.map((c) => (
                    <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setSelected(c)}>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Avatar sx={{ width: 30, height: 30, fontSize: 12 }}>{c.name.slice(0, 2).toUpperCase()}</Avatar>
                          <Box><Typography variant="body2" fontWeight={600}>{c.name || '(no name)'}</Typography>
                            {c.position && <Typography variant="caption" color="text.secondary">{c.position}</Typography>}</Box>
                        </Stack>
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Stack direction="row" spacing={0.3}>
                          <IconButton size="small" aria-label={`Call ${c.name || 'contact'}`} title="Call" disabled={!c.phone} onClick={() => c.phone && (window.location.href = `tel:${c.phone}`)}><PhoneIcon sx={{ fontSize: 15 }} color={c.phone ? 'primary' : 'disabled'} /></IconButton>
                          <IconButton size="small" aria-label={`Text ${c.name || 'contact'}`} title="Send SMS" disabled={!c.mobile} onClick={() => c.mobile && (window.location.href = `sms:${c.mobile}`)}><SmartphoneIcon sx={{ fontSize: 15 }} color={c.mobile ? 'primary' : 'disabled'} /></IconButton>
                          <IconButton size="small" aria-label={`Email ${c.name || 'contact'}`} title="Send email" disabled={!c.email} onClick={() => c.email && (window.location.href = `mailto:${c.email}`)}><EmailIcon sx={{ fontSize: 15 }} color={c.email ? 'primary' : 'disabled'} /></IconButton>
                        </Stack>
                      </TableCell>
                      <TableCell><Stack direction="row" spacing={0.3}>{(c.tags ?? []).slice(0, 2).map((t) => <Chip key={t} size="small" label={t} />)}</Stack></TableCell>
                      <TableCell><Typography variant="body2">{c.company}</Typography></TableCell>
                      <TableCell><Typography variant="caption" color="text.secondary">{relTime(c.updatedAt)}</Typography></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <TablePager {...pg.pager} />
              </>
            )}
        </Paper>
      </Box>

      {/* Right detail panel */}
      {selected && (
        <Paper sx={{ width: 300, p: 2, flexShrink: 0, alignSelf: 'flex-start', position: 'sticky', top: 12 }}>
          <Stack direction="row" spacing={1} alignItems="center" mb={1}>
            <Avatar sx={{ width: 44, height: 44 }}>{selected.name.slice(0, 2).toUpperCase()}</Avatar>
            <Box><Typography fontWeight={700}>{selected.name}</Typography><Typography variant="caption" color="text.secondary">{selected.position}</Typography></Box>
          </Stack>
          <Stack spacing={0.5} sx={{ mt: 1 }}>
            <Typography variant="body2">📞 {selected.phone || '—'}</Typography>
            <Typography variant="body2">📱 {selected.mobile || '—'}</Typography>
            <Typography variant="body2">✉ {selected.email || '—'}</Typography>
            <Typography variant="body2">🎂 {selected.birthdate || '—'}</Typography>
            <Typography variant="body2">🏢 {selected.company}</Typography>
          </Stack>
          {selected.tags?.length > 0 && <Box mt={1}><Typography variant="caption" color="text.secondary">Tags</Typography><Stack direction="row" spacing={0.3} mt={0.5}>{selected.tags.map((t) => <Chip key={t} size="small" label={t} />)}</Stack></Box>}
          <Button size="small" sx={{ mt: 2 }} onClick={() => setSelected(null)}>Close</Button>
        </Paper>
      )}

      {/* Create Contact form */}
      <Dialog open={formOpen} onClose={() => setFormOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Contact</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {saveError && <Alert severity="error">{saveError}</Alert>}
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Contact Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} fullWidth />
              <TextField size="small" label="Contact Name (EN)" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} fullWidth />
            </Stack>
            <Autocomplete options={companies} getOptionLabel={(o) => o.name} value={form.company}
              onChange={(_, v) => setForm({ ...form, company: v })} onInputChange={(_, v) => searchCompanies(v)}
              renderInput={(p) => <TextField {...p} size="small" label="Company *" />} />
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Position" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} fullWidth />
              <TextField size="small" type="date" label="Date of birth" value={form.birthdate} onChange={(e) => setForm({ ...form, birthdate: e.target.value })} InputLabelProps={{ shrink: true }} fullWidth />
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} fullWidth />
              <TextField size="small" label="Mobile" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} fullWidth />
            </Stack>
            <TextField size="small" label="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} fullWidth />
            <TextField size="small" label="Social Account" value={form.social} onChange={(e) => setForm({ ...form, social: e.target.value })} fullWidth />
            <Autocomplete multiple freeSolo options={[]} value={form.tags} onChange={(_, v) => setForm({ ...form, tags: v })}
              renderInput={(p) => <TextField {...p} size="small" label="Tags" placeholder="Type and press Enter" />} />
            <FormControlLabel control={<Switch checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />} label="Enabled" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFormOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={!form.company || !form.name.trim() || saving}>Create</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
