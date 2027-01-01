import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, InputAdornment, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import { errMsg } from '../../api/client';
import { ITEM_KINDS, kindLabel, materials, type Catalogue, type CatalogueItem } from '../../api/materialsInventory';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { TableSkeleton } from '../Skeletons';
import TablePager from '../TablePager';
import { toast } from '../toast';
import { usePagination } from '../../hooks/usePagination';
import { usePageState } from '../../hooks/usePageState';
import { formatMoney } from '../../utils/format';
import { printQrLabels } from '../../utils/qrLabels';
import { saveAuthedFile } from '../../utils/download';
import ImportDialog from './ImportDialog';
import ItemDetailDialog from './ItemDetailDialog';
import { ExportOnly } from '../../auth/exportAccess';

const NONE: CatalogueItem[] = [];

/**
 * The media list with the inventory's own fields (#34): consumable or asset, project, supplier,
 * unit cost and stock value, photos and assets - and the way into each item's detail, QR labels,
 * and Excel import / export. Stock itself still moves only on the Stock tab, through the ledger.
 */
export default function CatalogueTab({ openItem, onOpenAsset }: { openItem?: string | null; onOpenAsset?: (id: string) => void }) {
  const [data, setData] = useState<Catalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = usePageState('catalogue.q', '');
  const [kind, setKind] = usePageState('catalogue.kind', '');
  const [projectId, setProjectId] = usePageState('catalogue.project', '');
  const [picked, setPicked] = useState<string[]>([]);
  const [detail, setDetail] = useState<string | null>(openItem ?? null);
  const [importing, setImporting] = useState(false);

  useEffect(() => { if (openItem) setDetail(openItem); }, [openItem]);

  const load = useCallback(() => {
    setLoading(true); setError('');
    materials.catalogue({ q: q || undefined, kind: kind || undefined, projectId: projectId || undefined })
      .then(setData).catch((e) => { setData(null); setError(errMsg(e)); }).finally(() => setLoading(false));
  }, [q, kind, projectId]);
  useEffect(load, [load]);
  const rows = data?.items ?? NONE;
  const pg = usePagination(rows, 'inventory.catalogue');
  const can = data?.can;
  const totalValue = useMemo(() => rows.reduce((s, r) => s + (r.stockValue ?? 0), 0), [rows]);

  const labels = async () => {
    const ids = picked.length ? picked : rows.map((r) => r.id);
    if (!ids.length) return;
    if (ids.length > 300) { toast.error('Choose at most 300 items to print'); return; }
    try {
      const got = await materials.labels({ itemIds: ids });
      if (!printQrLabels(got.map((l) => ({ title: l.title, sub: l.sub, dataUrl: l.dataUrl })), 'Item QR labels')) toast.error('Allow pop-ups to print');
    } catch (e) { toast.error(errMsg(e)); }
  };
  const exportAs = (format: 'xlsx' | 'csv') => saveAuthedFile('/inventory/export', `inventory-items.${format}`, { what: 'items', format })
    .catch((e) => toast.error(errMsg(e)));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Box>
      <Paper sx={{ p: 1.5, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <TextField size="small" placeholder="Search item / code" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 200 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 140 }}>
            <MenuItem value="">All kinds</MenuItem>
            {ITEM_KINDS.map((k) => <MenuItem key={k.key} value={k.key}>{k.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} sx={{ minWidth: 180 }}>
            <MenuItem value="">All projects</MenuItem>
            <MenuItem value="none">No project</MenuItem>
            {(data?.projects ?? []).map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <ExportOnly>
          <Button size="small" variant="outlined" startIcon={<QrCode2Icon />} onClick={labels} disabled={!rows.length}>
            {picked.length ? `QR labels (${picked.length})` : 'QR labels'}
          </Button>
          {can?.seeCosts && (
            <>
              <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => exportAs('xlsx')}>Excel</Button>
              <Button size="small" variant="outlined" onClick={() => exportAs('csv')}>CSV</Button>
            </>
          )}
          </ExportOnly>
          {can?.editCatalogue && <Button size="small" variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>Import</Button>}
        </Stack>
      </Paper>

      {error ? <LoadError what="the media list" error={error} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell padding="checkbox" />
              <TableCell>Item</TableCell><TableCell>Kind</TableCell><TableCell>Project</TableCell>
              {can?.seeCosts && <TableCell>Supplier</TableCell>}
              {can?.seeCosts && <TableCell align="right">Unit cost</TableCell>}
              <TableCell align="right">On hand</TableCell>
              {can?.seeCosts && <TableCell align="right">Value (THB)</TableCell>}
              <TableCell align="right">Assets</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={can?.seeCosts ? 9 : 6} />}
              {!loading && pg.pageRows.map((it) => (
                <TableRow key={it.id} hover sx={{ cursor: 'pointer', opacity: it.isActive ? 1 : 0.55 }} onClick={() => setDetail(it.id)}>
                  <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                    <Checkbox size="small" checked={picked.includes(it.id)} onChange={() => toggle(it.id)} inputProps={{ 'aria-label': `Choose ${it.name}` }} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{it.name}</Typography>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <Typography variant="caption" color="text.secondary">{it.code}</Typography>
                      {it.low && <Chip size="small" color="warning" label="Low" sx={{ height: 16, fontSize: 9 }} />}
                      {it.photos > 0 && <Tooltip title={`${it.photos} photo${it.photos === 1 ? '' : 's'}`}><PhotoCameraOutlinedIcon sx={{ fontSize: 14, color: 'text.secondary' }} /></Tooltip>}
                    </Stack>
                  </TableCell>
                  <TableCell><Chip size="small" label={kindLabel(it.itemKind)} color={it.itemKind === 'asset' ? 'secondary' : 'default'} variant="outlined" /></TableCell>
                  <TableCell>{it.project ?? <Typography variant="caption" color="text.secondary">Any</Typography>}</TableCell>
                  {can?.seeCosts && <TableCell>{it.supplier ?? '-'}</TableCell>}
                  {can?.seeCosts && <TableCell align="right">{it.unitCost == null ? '-' : formatMoney(it.unitCost, 2)}</TableCell>}
                  <TableCell align="right"><Typography fontWeight={700}>{it.onHand}</Typography><Typography variant="caption" color="text.secondary">{it.unit}</Typography></TableCell>
                  {can?.seeCosts && <TableCell align="right">{it.stockValue == null ? '-' : formatMoney(it.stockValue, 2)}</TableCell>}
                  <TableCell align="right">{it.itemKind === 'asset' ? it.assets : '-'}</TableCell>
                </TableRow>
              ))}
              {!loading && can?.seeCosts && rows.length > 0 && (
                <TableRow><TableCell colSpan={7} sx={{ fontWeight: 800 }}>Stock value of the {rows.length} items shown</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{formatMoney(totalValue, 2)}</TableCell><TableCell /></TableRow>
              )}
              {!loading && rows.length === 0 && (
                <TableRow><TableCell colSpan={9} sx={{ p: 0 }}>
                  <EmptyState title={q || kind || projectId ? 'No matching items' : 'No items yet'}
                    message={q || kind || projectId ? 'Clear the filters to see every item.' : 'Items are added on the Media list page, or imported here from Excel.'} />
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          {!loading && <TablePager {...pg.pager} />}
        </Paper>
      )}

      {detail && data && (
        <ItemDetailDialog itemKey={detail} projects={data.projects} suppliers={data.suppliers} locations={data.locations}
          onClose={() => setDetail(null)} onChanged={load} onOpenAsset={onOpenAsset ? (id) => { setDetail(null); onOpenAsset(id); } : undefined} />
      )}
      {importing && <ImportDialog what="items" onClose={() => setImporting(false)} onDone={load} />}
    </Box>
  );
}
