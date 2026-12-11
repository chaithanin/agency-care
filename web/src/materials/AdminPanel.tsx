import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../api/client';
import { admin, type AdminItem, type AdminWarehouse, type Assignment } from './api';
import { useM } from './text';

/** Management's settings for the flow: the VAT rate, who approves, what agencies may see and at what price, which warehouse is which project's. */
export default function AdminPanel() {
  const { m } = useM();
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<Assignment[]>([]);
  const [items, setItems] = useState<AdminItem[]>([]);
  const [houses, setHouses] = useState<AdminWarehouse[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [add, setAdd] = useState({ roleKey: 'approver_l2', userId: '', agencyId: '', projectId: '' });

  const fail = (e: unknown) => { setOk(''); setErr(errMsg(e)); };
  const done = () => { setErr(''); setOk(m('staff.done')); };
  const load = useCallback(async () => {
    try {
      const [s, a, i, w, p] = await Promise.all([admin.settings(), admin.assignments(), admin.items(), admin.warehouses(), api.get<{ id: string; name: string }[]>('/projects').then((r) => r.data ?? [])]);
      setSettings(Object.fromEntries(s.settings.map((x) => [x.key, x.value]))); setRows(a); setItems(i); setHouses(w); setProjects(p);
    } catch (e) { fail(e); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = (fn: () => Promise<unknown>) => fn().then(() => { done(); return load(); }).catch(fail);
  const roleLabel = (k: string) => (k === 'approver_l1' ? m('admin.approverL1') : k === 'approver_l2' ? m('admin.approverL2') : m('admin.finance'));

  return (
    <Stack spacing={3}>
      {err && <Alert severity="error" onClose={() => setErr('')}>{err}</Alert>}
      {ok && <Alert severity="success" onClose={() => setOk('')}>{ok}</Alert>}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>{m('admin.settings')}</Typography>
        <Stack spacing={1.5} sx={{ maxWidth: 520 }}>
          <Stack direction="row" spacing={1}>
            <TextField id="mra-vat" size="small" label={m('admin.vat')} value={settings.vat_rate_default ?? ''} onChange={(e) => setSettings({ ...settings, vat_rate_default: e.target.value })} />
            <Button variant="outlined" onClick={() => save(() => admin.setSetting('vat_rate_default', settings.vat_rate_default ?? ''))}>{m('staff.save')}</Button>
          </Stack>
          {/* A rule with no saved value is ON (the API's default), so only an explicit 'false' unticks the box. */}
          {(['require_payment_before_issue', 'separate_duties', 'require_handover_evidence'] as const).map((k) => (
            <FormControlLabel key={k} label={k === 'separate_duties' ? m('admin.separate') : k === 'require_handover_evidence' ? m('admin.requireProof') : m('admin.requirePay')}
              control={<Checkbox checked={settings[k] !== 'false'} onChange={(e) => save(() => admin.setSetting(k, String(e.target.checked)))} />} />
          ))}
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, overflowX: 'auto' }}>
        <Typography variant="subtitle1">{m('admin.assignments')}</Typography>
        <Typography variant="caption" color="text.secondary">{m('admin.l1Note')}</Typography>
        <Table size="small" sx={{ mt: 1 }}>
          <TableHead><TableRow><TableCell>{m('admin.role')}</TableCell><TableCell>{m('admin.user')}</TableCell><TableCell>{m('staff.agency')}</TableCell><TableCell>{m('portal.project')}</TableCell><TableCell /></TableRow></TableHead>
          <TableBody>
            {rows.map((a) => (
              <TableRow key={a.id}>
                <TableCell>{roleLabel(a.roleKey)}</TableCell><TableCell>{a.userName}</TableCell><TableCell>{a.agencyName ?? '—'}</TableCell><TableCell>{a.projectName ?? '—'}</TableCell>
                <TableCell><Button size="small" color="error" onClick={() => save(() => admin.closeAssignment(a.id))}>{m('admin.closeIt')}</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ mt: 2 }}>
          <TextField id="mra-role" select size="small" label={m('admin.role')} value={add.roleKey} onChange={(e) => setAdd({ ...add, roleKey: e.target.value })} sx={{ minWidth: 200 }}>
            <MenuItem value="approver_l1">{m('admin.approverL1')}</MenuItem><MenuItem value="approver_l2">{m('admin.approverL2')}</MenuItem><MenuItem value="finance">{m('admin.finance')}</MenuItem>
          </TextField>
          <TextField id="mra-user" size="small" label={m('admin.user')} value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })} />
          <TextField id="mra-agency" size="small" label={m('admin.agencyId')} value={add.agencyId} onChange={(e) => setAdd({ ...add, agencyId: e.target.value })} />
          <TextField id="mra-project" select size="small" label={m('admin.projectId')} value={add.projectId} onChange={(e) => setAdd({ ...add, projectId: e.target.value })} sx={{ minWidth: 200 }}>
            <MenuItem value="">—</MenuItem>{projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <Button variant="contained" disabled={!add.userId.trim()} onClick={() => save(() => admin.addAssignment({ roleKey: add.roleKey, userId: add.userId.trim(), agencyId: add.agencyId.trim() || undefined, projectId: add.projectId || undefined }).then(() => setAdd({ ...add, userId: '' })))}>{m('admin.add')}</Button>
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, overflowX: 'auto' }}>
        <Typography variant="subtitle1">{m('admin.warehouses')}</Typography>
        <Table size="small">
          <TableBody>
            {houses.map((w) => (
              <TableRow key={w.id}>
                <TableCell>{w.name}{w.isActive ? '' : ' (off)'}</TableCell>
                <TableCell>
                  <TextField id={`mra-w-${w.id}`} select size="small" label={m('admin.linkedProject')} value={w.projectId ?? ''} sx={{ minWidth: 240 }}
                    onChange={(e) => save(() => admin.linkWarehouse(w.id, e.target.value || null))}>
                    <MenuItem value="">{m('admin.none')}</MenuItem>{projects.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                  </TextField>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, overflowX: 'auto' }}>
        <Typography variant="subtitle1">{m('admin.items')}</Typography>
        <Table size="small">
          <TableHead><TableRow>
            <TableCell>{m('portal.lines')}</TableCell><TableCell>{m('admin.visible')}</TableCell><TableCell>{m('admin.pricing')}</TableCell><TableCell>{m('admin.unitPrice')}</TableCell>
            <TableCell>{m('admin.priceIncl')}</TableCell><TableCell>{m('admin.vatApplies')}</TableCell><TableCell>{m('admin.maxPer')}</TableCell><TableCell>{m('admin.lowAt')}</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {items.map((it) => <ItemRow key={it.id} item={it} onSave={(b) => save(() => admin.setItem(it.id, b))} />)}
          </TableBody>
        </Table>
      </Paper>
    </Stack>
  );
}

function ItemRow({ item, onSave }: { item: AdminItem; onSave: (b: Parameters<typeof admin.setItem>[1]) => void }) {
  const [price, setPrice] = useState(item.unitPrice ?? '');
  const [max, setMax] = useState(item.maxPerRequest?.toString() ?? '');
  const [low, setLow] = useState(item.lowStockThreshold?.toString() ?? '');
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  return (
    <TableRow>
      <TableCell>{item.name}<Typography variant="caption" color="text.secondary" display="block">{item.code} · {item.category}</Typography></TableCell>
      <TableCell><Checkbox checked={item.agencyVisible} onChange={(e) => onSave({ agencyVisible: e.target.checked })} inputProps={{ 'aria-label': 'visible' }} /></TableCell>
      <TableCell>
        <TextField id={`mra-pt-${item.id}`} select size="small" value={item.pricingType} onChange={(e) => onSave({ pricingType: e.target.value as 'FREE' | 'PAID' })} sx={{ minWidth: 90 }}>
          <MenuItem value="FREE">Free</MenuItem><MenuItem value="PAID">Paid</MenuItem>
        </TextField>
      </TableCell>
      <TableCell>
        <TextField id={`mra-up-${item.id}`} size="small" value={price} disabled={item.pricingType !== 'PAID'} onChange={(e) => setPrice(e.target.value)} onBlur={() => price !== (item.unitPrice ?? '') && onSave({ unitPrice: price.trim() || null })} sx={{ width: 110 }} />
      </TableCell>
      <TableCell><Checkbox checked={item.priceIncludesVat} disabled={item.pricingType !== 'PAID'} onChange={(e) => onSave({ priceIncludesVat: e.target.checked })} inputProps={{ 'aria-label': 'price includes VAT' }} /></TableCell>
      <TableCell><Checkbox checked={item.vatApplicable} disabled={item.pricingType !== 'PAID'} onChange={(e) => onSave({ vatApplicable: e.target.checked })} inputProps={{ 'aria-label': 'VAT applies' }} /></TableCell>
      <TableCell><TextField id={`mra-mx-${item.id}`} size="small" type="number" value={max} onChange={(e) => setMax(e.target.value)} onBlur={() => num(max) !== item.maxPerRequest && onSave({ maxPerRequest: num(max) })} sx={{ width: 90 }} /></TableCell>
      <TableCell><TextField id={`mra-lw-${item.id}`} size="small" type="number" value={low} onChange={(e) => setLow(e.target.value)} onBlur={() => num(low) !== item.lowStockThreshold && onSave({ lowStockThreshold: num(low) })} sx={{ width: 90 }} /></TableCell>
    </TableRow>
  );
}
