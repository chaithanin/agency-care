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

  // posm form
  const [posmItem, setPosmItem] = useState('');
  const [posmQty, setPosmQty] = useState('1');

  // sales form
  const [product, setProduct] = useState('');
  const [offered, setOffered] = useState('');
  const [sold, setSold] = useState('');
  const [amount, setAmount] = useState('');

  const loadLists = () => {
    api.get('/posm/transactions', { params: { visitPlanId } }).then((r) => setTxns(r.data));
    api.get('/sales', { params: { visitPlanId } }).then((r) => setSales(r.data));
  };
  useEffect(() => {
    api.get('/posm/items').then((r) => setItems(r.data));
    api.get('/products').then((r) => setProducts(r.data));
    loadLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitPlanId]);

  const giveOut = async () => {
    setErr('');
    if (!posmItem) return;
    try {
      await api.post('/posm/transactions', {
        visitPlanId,
        posmItemId: posmItem,
        quantity: Number(posmQty),
      });
      setPosmItem('');
      setPosmQty('1');
      loadLists();
      api.get('/posm/items').then((r) => setItems(r.data)); // refresh stock
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  const recordSale = async () => {
    setErr('');
    if (!product) return;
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

      {/* ---- POSM ---- */}
      <Paper sx={{ p: 2, mb: 2, overflowX: 'auto' }}>
        <Typography variant="h6" fontWeight={700} mb={1}>
          {t('va.posmTitle')}
        </Typography>
        {isSales && (
          <Stack direction="row" spacing={1} mb={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField
              select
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
              value={posmQty}
              onChange={(e) => setPosmQty(e.target.value)}
              sx={{ width: 100 }}
            />
            <Button variant="outlined" onClick={giveOut}>
              {t('common.save')}
            </Button>
          </Stack>
        )}
        {txns.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t('va.noPosm')}
          </Typography>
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
              value={offered}
              onChange={(e) => setOffered(e.target.value)}
              sx={{ width: 80 }}
            />
            <TextField
              size="small"
              type="number"
              label={t('va.sold')}
              value={sold}
              onChange={(e) => setSold(e.target.value)}
              sx={{ width: 80 }}
            />
            <TextField
              size="small"
              type="number"
              label={t('va.amount')}
              placeholder="auto"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              sx={{ width: 110 }}
            />
            <Button variant="outlined" onClick={recordSale}>
              {t('common.save')}
            </Button>
          </Stack>
        )}
        {sales.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t('va.noSales')}
          </Typography>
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
                  <TableCell align="right">{s.amount.toLocaleString()}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={3} align="right" sx={{ fontWeight: 700 }}>
                  {t('va.total')}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>
                  {totalSales.toLocaleString()}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        )}
      </Paper>
    </>
  );
}
