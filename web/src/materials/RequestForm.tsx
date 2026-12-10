import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Divider, IconButton, MenuItem, Paper, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { errMsg } from '../api/client';
import { portal, type DraftBody, type PortalMaterial, type PortalProject, type PortalRequest } from './api';
import { baht, newKey } from './format';
import { useM } from './text';

const availColor = (a: PortalMaterial['availability']) => (a === 'Available' ? 'success' : a === 'Low stock' ? 'warning' : a === 'Out of stock' ? 'error' : 'default') as 'success' | 'warning' | 'error' | 'default';

/**
 * Choose materials and send the request. Used for a new request and for rewriting one that is a draft or was
 * sent back. Nothing here works out a price: the prices on the cards are the catalogue's, and the totals the
 * agency signs off on are the server's, shown on the request page after it is saved.
 */
export default function RequestForm({ existing, onSaved }: { existing?: PortalRequest; onSaved: (id: string) => void }) {
  const { m } = useM();
  const [projects, setProjects] = useState<PortalProject[]>([]);
  const [projectCode, setProjectCode] = useState(existing?.project?.code ?? '');
  const [materials, setMaterials] = useState<PortalMaterial[]>([]);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries((existing?.lines ?? []).map((l) => [l.materialId, l.requestedQty])));
  const [category, setCategory] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'FREE' | 'PAID'>('all');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState<'PICKUP' | 'DELIVERY'>(existing?.fulfilmentMethod ?? 'PICKUP');
  const [address, setAddress] = useState(existing?.deliveryAddress ?? '');
  const [neededBy, setNeededBy] = useState(existing?.neededBy?.slice(0, 10) ?? '');
  const [purpose, setPurpose] = useState(existing?.purpose ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey); // one attempt = one key: pressing Save twice cannot create two requests

  useEffect(() => { portal.projects().then((p) => { setProjects(p); setProjectCode((c) => c || p.find((x) => x.canRequest)?.code || ''); }).catch((e) => setError(errMsg(e))); }, []);
  useEffect(() => {
    if (!projectCode) { setMaterials([]); return; }
    portal.materials(projectCode).then(setMaterials).catch((e) => setError(errMsg(e)));
  }, [projectCode]);

  const byId = useMemo(() => new Map(materials.map((x) => [x.id, x])), [materials]);
  const categories = useMemo(() => ['all', ...Array.from(new Set(materials.map((x) => x.category))).sort()], [materials]);
  const shown = materials.filter((x) => (category === 'all' || x.category === category) && (typeFilter === 'all' || x.pricingType === typeFilter)
    && (!search.trim() || `${x.name} ${x.code}`.toLowerCase().includes(search.trim().toLowerCase())));
  const picked = Object.entries(qty).filter(([, n]) => n > 0).map(([id, n]) => ({ id, n, item: byId.get(id) }));
  const kinds = new Set(picked.map((p) => p.item?.pricingType).filter(Boolean));
  const mixed = kinds.size > 1;

  const setQ = (id: string, n: number) => setQty((q) => ({ ...q, [id]: Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0 }));

  const save = async () => {
    setError(''); setBusy(true);
    const body: DraftBody = {
      projectCode, fulfilmentMethod: method, deliveryAddress: method === 'DELIVERY' ? address.trim() || null : null,
      neededBy: neededBy || null, purpose: purpose.trim() || null, note: note.trim() || null,
      items: picked.map((p) => ({ materialId: p.id, qty: p.n })),
    };
    try {
      const out = existing ? await portal.update(existing.id, body) : await portal.create(body, key);
      onSaved(out.id);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const canSave = !!projectCode && picked.length > 0 && !mixed && (method === 'PICKUP' || address.trim().length > 0) && !busy;
  const noProject = projects.length > 0 && !projects.some((p) => p.canRequest);

  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) 360px' }, alignItems: 'start' }}>
      <Stack spacing={2}>
        {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
        {(projects.length === 0 || noProject) && <Alert severity="info">{m('portal.noProject')}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField id="mr-project" select size="small" label={m('portal.project')} value={projectCode} onChange={(e) => setProjectCode(e.target.value)} sx={{ minWidth: 220 }}>
            {projects.map((p) => <MenuItem key={p.code} value={p.code} disabled={!p.canRequest}>{p.name}{p.canRequest ? '' : ` — ${m('portal.projectNoStock')}`}</MenuItem>)}
          </TextField>
          <TextField id="mr-search" size="small" label={m('portal.search')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ flex: 1 }} />
          <TextField id="mr-type" select size="small" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | 'FREE' | 'PAID')} sx={{ minWidth: 140 }}>
            <MenuItem value="all">{m('portal.all')}</MenuItem><MenuItem value="FREE">{m('portal.free')}</MenuItem><MenuItem value="PAID">{m('portal.paid')}</MenuItem>
          </TextField>
        </Stack>
        <Tabs value={category} onChange={(_, v) => setCategory(v)} variant="scrollable" allowScrollButtonsMobile>
          {categories.map((c) => <Tab key={c} value={c} label={c === 'all' ? m('portal.all') : c} />)}
        </Tabs>
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
          {shown.map((x) => (
            <Paper key={x.id} variant="outlined" sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start">
                <Typography fontWeight={600} sx={{ wordBreak: 'break-word' }}>{x.name}</Typography>
                {x.availability && <Chip size="small" color={availColor(x.availability)} label={m(x.availability)} />}
              </Stack>
              <Typography variant="caption" color="text.secondary">{x.code} · {x.category} · {x.unit}</Typography>
              {x.description && <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>{x.description}</Typography>}
              <Typography variant="body2">
                {x.pricingType === 'FREE' ? <Chip size="small" variant="outlined" label={m('portal.free')} /> : <>฿{baht(x.unitPrice)} <Typography component="span" variant="caption" color="text.secondary">/{x.unit} · {x.vatApplicable ? (x.priceIncludesVat ? m('portal.inVat') : m('portal.exVat')) : 'No VAT'}</Typography></>}
              </Typography>
              {x.maxPerRequest != null && <Typography variant="caption" color="text.secondary">{m('portal.max')} {x.maxPerRequest} {m('portal.perRequest')}</Typography>}
              <Box sx={{ flex: 1 }} />
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField id={`mr-qty-${x.id}`} size="small" type="number" label="Qty" value={qty[x.id] ?? ''} onChange={(e) => setQ(x.id, Number(e.target.value))}
                  slotProps={{ htmlInput: { min: 0, max: x.maxPerRequest ?? undefined } }} sx={{ width: 100 }} disabled={x.availability === 'Out of stock'} />
                <Button size="small" variant="outlined" disabled={x.availability === 'Out of stock'} onClick={() => setQ(x.id, (qty[x.id] ?? 0) + 1)}>{m('portal.add')}</Button>
              </Stack>
            </Paper>
          ))}
        </Box>
      </Stack>

      <Paper variant="outlined" sx={{ p: 2, position: { md: 'sticky' }, top: { md: 72 } }}>
        <Stack spacing={1.5}>
          <Typography variant="h6">{m('portal.cart')}</Typography>
          {picked.length === 0 && <Typography color="text.secondary">{m('portal.cartEmpty')}</Typography>}
          {picked.map((p) => (
            <Stack key={p.id} direction="row" spacing={1} alignItems="center">
              <Typography sx={{ flex: 1, wordBreak: 'break-word' }} variant="body2">{p.item?.name ?? p.id}</Typography>
              <Typography variant="body2">× {p.n}</Typography>
              <IconButton size="small" aria-label="remove" onClick={() => setQ(p.id, 0)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
          {mixed && <Alert severity="warning"><strong>{m('portal.mixedTitle')}</strong> — {m('portal.onePricingOnly')}</Alert>}
          <Divider />
          <TextField id="mr-method" select size="small" label={m('portal.method')} value={method} onChange={(e) => setMethod(e.target.value as 'PICKUP' | 'DELIVERY')}>
            <MenuItem value="PICKUP">{m('portal.pickup')}</MenuItem><MenuItem value="DELIVERY">{m('portal.delivery')}</MenuItem>
          </TextField>
          {method === 'DELIVERY' && <TextField id="mr-address" size="small" multiline minRows={2} label={m('portal.address')} value={address} onChange={(e) => setAddress(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />}
          <TextField id="mr-needed" size="small" type="date" label={m('portal.neededBy')} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField id="mr-purpose" size="small" label={m('portal.purpose')} value={purpose} onChange={(e) => setPurpose(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <TextField id="mr-note" size="small" label={m('portal.note')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <Button variant="contained" disabled={!canSave} onClick={save}>{existing ? m('portal.saveChanges') : m('portal.saveDraft')}</Button>
        </Stack>
      </Paper>
    </Box>
  );
}
