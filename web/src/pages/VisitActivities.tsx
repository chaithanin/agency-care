import { useEffect, useState } from 'react';
import {
  Paper,
  Typography,
  Stack,
  TextField,
  MenuItem,
  Button,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Alert,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { formatMoney } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { useT } from '../i18n';

interface PosmItem {
  id: string;
  name: string;
  unit: string;
  stockQty: number;
}
interface Product {
  id: string;
  name: string;
  price: number;
}
interface PosmTxn {
  id: string;
  quantity: number;
  posmItem: { name: string; unit: string };
}
interface SalesRow {
  id: string;
  qtyOffered: number;
  qtySold: number;
  amount: number;
  product: { name: string };
}

export default function VisitActivities({
  visitPlanId,
  isSales,
}: {
  visitPlanId: string;
  isSales: boolean;
}) {
  const { t } = useT();
  const [items, setItems] = useState<PosmItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [txns, setTxns] = useState<PosmTxn[]>([]);
  const [sales, setSales] = useState<SalesRow[]>([]);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // posm form
  const [posmItem, setPosmItem] = useState('');
  const [posmQty, setPosmQty] = useState('1');

  // sales form
  const [product, setProduct] = useState('');
  const [offered, setOffered] = useState('');
  const [sold, setSold] = useState('');
  const [amount, setAmount] = useState('');

  const loadLists = () => {
    setLoadError(null);
    Promise.all([
      api.get('/posm/transactions', { params: { visitPlanId } }).then((r) => setTxns(r.data)),
      api.get('/sales', { params: { visitPlanId } }).then((r) => setSales(r.data)),
    ]).catch((e) => setLoadError(errMsg(e)));
  };
  useEffect(() => {
    // option lookups — a failure only empties the pickers
    api.get('/posm/items').then((r) => setItems(r.data)).catch(() => {});
    api.get('/products').then((r) => setProducts(r.data)).catch(() => {});
    loadLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitPlanId]);

  const giveOut = async () => {
    setErr('');
    if (!posmItem) { setErr('Choose the material to hand out'); return; }
    if (!(Number(posmQty) >= 1)) { setErr('Enter a material quantity of at least 1'); return; }
    setSaving(true);
    try {
      await api.post('/posm/transactions', {
        visitPlanId,
        posmItemId: posmItem,
        quantity: Number(posmQty),
      });
      setPosmItem('');
      setPosmQty('1');
      loadLists();
      api.get('/posm/items').then((r) => setItems(r.data)).catch(() => {}); // refresh stock
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const recordSale = async () => {
    setErr('');
    if (!product) { setErr('Choose the product sold'); return; }
    if ([offered, sold, amount].some((v) => v !== '' && Number(v) < 0)) { setErr('Offered, sold and amount can’t be negative'); return; }
    setSaving(true);
    try {
      await api.post('/sales', {
        visitPlanId,
        productId: product,
        qtyOffered: offered ? Number(offered) : 0,
        qtySold: sold ? Number(sold) : 0,
        amount: amount ? Number(amount) : undefined,
      });
      setProduct('');
      setOffered('');
      setSold('');
      setAmount('');
      loadLists();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const totalSales = sales.reduce((s, r) => s + r.amount, 0);

  return (
    <>
      {err && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {err}
        </Alert>
      )}
      {loadError && <LoadError what="materials and sales for this visit" error={loadError} onRetry={loadLists} />}

      {/* ---- POSM ---- */}
      <Paper sx={{ p: 2, mb: 2, overflowX: 'auto' }}>
        <Typography variant="h6" fontWeight={700} mb={1}>
          {t('va.posmTitle')}
        </Typography>
        {isSales && (
          <Stack direction="row" spacing={1} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField
              select
              required
              size="small"
              label={t('va.media')}
              value={posmItem}
              onChange={(e) => setPosmItem(e.target.value)}
              sx={{ minWidth: 180 }}
            >
              {items.map((i) => (
                <MenuItem key={i.id} value={i.id} disabled={i.stockQty <= 0}>
                  {i.name} ({t('va.left')} {i.stockQty})
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              type="number"
              label={t('va.qty')}
              inputProps={{ min: 1 }}
              value={posmQty}
              onChange={(e) => setPosmQty(e.target.value)}
              sx={{ width: 100 }}
            />
            <Button variant="outlined" onClick={giveOut} disabled={saving}>
              {t('common.save')}
            </Button>
          </Stack>
        )}
        {loadError ? null : txns.length === 0 ? (
          <EmptyState title={t('va.noPosm')} message={isSales ? 'Choose a material and quantity above to record a hand-out.' : undefined} />
        ) : (
          <Table size="small">
            <TableBody>
              {txns.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>{t.posmItem.name}</TableCell>
                  <TableCell align="right">
                    {t.quantity} {t.posmItem.unit}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>

      {/* ---- Sales ---- */}
      <Paper sx={{ p: 2, mb: 2, overflowX: 'auto' }}>
        <Typography variant="h6" fontWeight={700} mb={1}>
          {t('va.salesTitle')}
        </Typography>
        {isSales && (
          <Stack direction="row" spacing={1} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField
              select
              required
              size="small"
              label={t('va.product')}
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              sx={{ minWidth: 160 }}
            >
              {products.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              type="number"
              label={t('va.offered')}
              inputProps={{ min: 0 }}
              value={offered}
              onChange={(e) => setOffered(e.target.value)}
              sx={{ width: 80 }}
            />
            <TextField
              size="small"
              type="number"
              label={t('va.sold')}
              inputProps={{ min: 0 }}
              value={sold}
              onChange={(e) => setSold(e.target.value)}
              sx={{ width: 80 }}
            />
            <TextField
              size="small"
              type="number"
              label={t('va.amount')}
              placeholder="auto"
              inputProps={{ min: 0 }}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              sx={{ width: 110 }}
            />
            <Button variant="outlined" onClick={recordSale} disabled={saving}>
              {t('common.save')}
            </Button>
          </Stack>
        )}
        {loadError ? null : sales.length === 0 ? (
          <EmptyState title={t('va.noSales')} message={isSales ? 'Choose a product above to record a sale from this visit.' : undefined} />
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('va.product')}</TableCell>
                <TableCell align="right">{t('va.offered')}</TableCell>
                <TableCell align="right">{t('va.sold')}</TableCell>
                <TableCell align="right">{t('va.amountShort')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {sales.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>{s.product.name}</TableCell>
                  <TableCell align="right">{s.qtyOffered}</TableCell>
                  <TableCell align="right">{s.qtySold}</TableCell>
                  <TableCell align="right">{formatMoney(s.amount)}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={3} align="right" sx={{ fontWeight: 700 }}>
                  {t('va.total')}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>
                  {formatMoney(totalSales)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        )}
      </Paper>
    </>
  );
}
