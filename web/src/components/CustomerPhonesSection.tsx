import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton,
  Link, MenuItem, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PhoneIcon from '@mui/icons-material/Phone';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import EditIcon from '@mui/icons-material/Edit';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { api, errMsg } from '../api/client';
import { toast } from './toast';
import { confirmAction } from './confirm';
import {
  PHONE_KINDS, offersWhatsApp, phoneCaption, sourceText, telHref, waHref, type CustomerPhone,
} from '../utils/customerPhones';

/**
 * The customer's further numbers on the customer page (owner, 2026-12-15, #11): each with a call link
 * and, for a WhatsApp number or a mobile, a WhatsApp link. Whoever may edit the customer (`editable`,
 * the server's own rule) adds, edits, marks one primary and removes them; the server writes each change
 * to the customer's History. Telephone and Mobile above stay the customer's main two: nothing here
 * changes them, and changing them removes nothing here.
 */
export default function CustomerPhonesSection({ customerId, phones, editable }: {
  customerId: string;
  /** null when they could not be read; absent from an older server */
  phones?: CustomerPhone[] | null;
  editable: boolean;
}) {
  const [list, setList] = useState<CustomerPhone[] | null>(phones ?? null);
  const [editing, setEditing] = useState<CustomerPhone | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setList(phones ?? null); }, [phones]);
  if (phones === undefined) return null;

  const send = async (call: () => Promise<{ data: { phones: CustomerPhone[] } }>, done: string) => {
    setBusy(true);
    try {
      const { data } = await call();
      setList(data.phones ?? []);
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally { setBusy(false); }
  };
  const base = `/customer-leads/${customerId}/phones`;
  const makePrimary = (p: CustomerPhone) => send(() => api.patch(`${base}/${p.id}`, { isPrimary: true }), 'Marked as the primary number');
  const remove = async (p: CustomerPhone) => {
    const ok = await confirmAction({
      title: `Remove ${p.number}?`,
      message: 'It is removed from this customer only. Telephone and Mobile are not changed.',
      confirmLabel: 'Remove', destructive: true,
    });
    if (ok) await send(() => api.delete(`${base}/${p.id}`), 'Number removed');
  };

  return (
    <Box sx={{ mt: 1 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="caption" color="text.secondary">Other numbers</Typography>
        {editable && list && (
          <Button size="small" startIcon={<AddIcon fontSize="small" />} onClick={() => setEditing('new')} disabled={busy}>Add number</Button>
        )}
      </Stack>
      {!list ? (
        <Typography variant="caption" color="text.disabled">The other numbers could not be read just now.</Typography>
      ) : list.length === 0 ? (
        <Typography variant="caption" color="text.disabled">None</Typography>
      ) : (
        <Stack spacing={0.75} sx={{ mt: 0.5 }}>
          {list.map((p) => {
            const wa = offersWhatsApp(p) ? waHref(p) : null;
            return (
              <Stack key={p.id} direction="row" alignItems="flex-start" gap={0.5}>
                <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                  <Link href={telHref(p)} underline="hover" aria-label={`Call ${p.number}`} sx={{ fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{p.number}</Link>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {phoneCaption(p)}{sourceText(p.source) ? ` · ${sourceText(p.source)}` : ''}
                  </Typography>
                </Box>
                <Tooltip title={`Call ${p.number}`}><IconButton size="small" component="a" href={telHref(p)} aria-label={`Call ${p.number}`}><PhoneIcon fontSize="small" color="primary" /></IconButton></Tooltip>
                {wa && (
                  <Tooltip title={`WhatsApp ${p.number}`}>
                    <IconButton size="small" component="a" href={wa} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${p.number}`}>
                      <WhatsAppIcon fontSize="small" sx={{ color: '#25D366' }} />
                    </IconButton>
                  </Tooltip>
                )}
                {editable && (
                  <>
                    <Tooltip title={p.isPrimary ? 'The primary number' : 'Mark as the primary number'}>
                      <span>
                        <IconButton size="small" aria-label={p.isPrimary ? `${p.number} is the primary number` : `Mark ${p.number} as the primary number`}
                          disabled={busy || p.isPrimary} onClick={() => makePrimary(p)}>
                          {p.isPrimary ? <StarIcon fontSize="small" color="warning" /> : <StarBorderIcon fontSize="small" />}
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title="Edit"><span><IconButton size="small" aria-label={`Edit ${p.number}`} disabled={busy} onClick={() => setEditing(p)}><EditIcon fontSize="small" /></IconButton></span></Tooltip>
                    <Tooltip title="Remove"><span><IconButton size="small" aria-label={`Remove ${p.number}`} disabled={busy} onClick={() => remove(p)}><DeleteOutlineIcon fontSize="small" /></IconButton></span></Tooltip>
                  </>
                )}
              </Stack>
            );
          })}
        </Stack>
      )}
      {editing && (
        <PhoneDialog
          phone={editing === 'new' ? null : editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            const ok = editing === 'new'
              ? await send(() => api.post(base, v), 'Number added')
              : await send(() => api.patch(`${base}/${editing.id}`, v), 'Number saved');
            if (ok) setEditing(null);
          }}
        />
      )}
    </Box>
  );
}

type PhoneValues = { number: string; kind: string; label: string; isPrimary: boolean };

function PhoneDialog({ phone, busy, onClose, onSave }: {
  phone: CustomerPhone | null; busy: boolean; onClose: () => void; onSave: (v: PhoneValues) => void;
}) {
  const [v, setV] = useState<PhoneValues>({
    number: phone?.number ?? '', kind: phone?.kind ?? 'mobile', label: phone?.label ?? '', isPrimary: phone?.isPrimary ?? false,
  });
  const set = (k: keyof PhoneValues) => (value: string | boolean) => setV((x) => ({ ...x, [k]: value }));
  const blank = !v.number.trim();
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{phone ? 'Edit number' : 'Add a number'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Number" required autoFocus value={v.number} onChange={(e) => set('number')(e.target.value)}
            helperText="A number outside Thailand needs its country code, for example +7 916 123 4567" inputProps={{ maxLength: 40, inputMode: 'tel' }} />
          <TextField select label="Kind" value={v.kind} onChange={(e) => set('kind')(e.target.value)}>
            {PHONE_KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{k.label}</MenuItem>)}
          </TextField>
          <TextField label="Label (optional)" value={v.label} onChange={(e) => set('label')(e.target.value)}
            placeholder="Work, home, assistant…" inputProps={{ maxLength: 40 }} />
          <FormControlLabel control={<Checkbox checked={v.isPrimary} onChange={(e) => set('isPrimary')(e.target.checked)} />}
            label="The primary one of these numbers" />
          {phone?.source && phone.source !== 'manual' && (
            <Alert severity="info" variant="outlined">{`This number came ${sourceText(phone.source)}.`}</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || blank} onClick={() => onSave({ ...v, number: v.number.trim(), label: v.label.trim() })}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}
