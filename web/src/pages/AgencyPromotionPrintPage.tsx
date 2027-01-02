import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Stack } from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../api/client';
import PromotionLetter, { LETTER_ELEMENT_ID, PRINT_STYLE } from '../components/promotion/PromotionLetter';
import {
  type AgencyPromotion, type DocumentBranding, exportLetterToPdf, pdfFilename,
} from '../utils/promotionDoc';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import { ExportOnly } from '../auth/exportAccess';

/**
 * หน้าพิมพ์จดหมาย A4 — เปิดจากปุ่ม Print แล้วสั่งพิมพ์อัตโนมัติหนึ่งครั้ง
 * CSS ในโหมดพิมพ์ซ่อนทุกอย่างนอกจากตัวจดหมาย (เมนู ปุ่ม แถบบน)
 */
export default function AgencyPromotionPrintPage() {
  const { id } = useParams();
  const [promo, setPromo] = useState<AgencyPromotion | null>(null);
  const [branding, setBranding] = useState<DocumentBranding | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/agency-promotions/${id}`).then((r) => setPromo(r.data)).catch((e) => setErr(errMsg(e)));
    api.get('/agency-promotions/meta/branding').then((r) => setBranding(r.data)).catch(() => {});
  }, [id]);

  useEffect(() => {
    if (!promo) return;
    const t = setTimeout(() => {
      window.print();
      api.post(`/agency-promotions/${promo.id}/track/printed`).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [promo]);

  if (err) return <Box sx={{ p: 4 }}><Alert severity="error">{err}</Alert></Box>;
  if (!promo) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <style>{PRINT_STYLE}</style>
      <Box className="no-print" sx={{ alignSelf: 'stretch' }}>
        <PageBreadcrumbs items={[
          { label: 'Promotions', to: '/agency-care/promotions' },
          { label: promo.promotionNumber, to: `/agency-care/promotions/${promo.id}` },
          { label: 'Print' },
        ]} />
      </Box>
      <ExportOnly>
      <Stack direction="row" spacing={1} className="no-print">
        <Button variant="contained" startIcon={<PrintIcon />} onClick={() => window.print()}>Print A4</Button>
        <Button
          startIcon={<DownloadIcon />} disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await exportLetterToPdf(LETTER_ELEMENT_ID, pdfFilename(promo));
              api.post(`/agency-promotions/${promo.id}/track/pdf_downloaded`).catch(() => {});
            } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
          }}
        >Download PDF</Button>
      </Stack>
      </ExportOnly>
      <PromotionLetter promo={promo} branding={branding} />
    </Box>
  );
}
