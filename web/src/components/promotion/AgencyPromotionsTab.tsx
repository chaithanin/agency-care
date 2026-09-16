import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Button, CircularProgress, Paper, Stack, Table, TableBody, TableCell, TableHead,
  TableRow, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DescriptionIcon from '@mui/icons-material/Description';
import { api, errMsg } from '../../api/client';
import { StatusChip } from '../../pages/AgencyPromotionsPage';
import { type AgencyPromotion, shortDate } from '../../utils/promotionDoc';

/** แท็บ Promotions ในหน้าโปรไฟล์ Agency — ประวัติทั้งหมดของเอเจนซี่รายนี้ */
export default function AgencyPromotionsTab({ agencyId }: { agencyId: string }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AgencyPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    setLoading(true);
    api.get(`/agencies/${agencyId}/promotions`)
      .then((r) => setRows(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [agencyId]);

  if (loading) return <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={24} /></Box>;
  if (err) return <Typography color="error">{err}</Typography>;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
        <Typography variant="body2" color="text.secondary">
          {rows.length} promotions in total — kept permanently, expired ones included
        </Typography>
        <Button size="small" variant="outlined" startIcon={<AddIcon />}
          onClick={() => navigate(`/agency-care/promotions/create?agencyId=${agencyId}`)}>
          New Promotion
        </Button>
      </Stack>

      {rows.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', borderStyle: 'dashed', borderRadius: 2 }}>
          <Typography variant="body2" color="text.secondary">No promotions for this agency yet</Typography>
        </Paper>
      ) : (
        <Paper variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Promotion No.</TableCell>
                <TableCell>Promotion</TableCell>
                <TableCell>Offer</TableCell>
                <TableCell>Projects</TableCell>
                <TableCell>Start Date</TableCell>
                <TableCell>End Date</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Document</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id} hover sx={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/agency-care/promotions/${p.id}`)}>
                  <TableCell sx={{ fontFamily: 'monospace' }}>{p.promotionNumber}</TableCell>
                  <TableCell>{p.title}</TableCell>
                  <TableCell sx={{ maxWidth: 220 }}>
                    <Typography variant="body2" noWrap title={p.offerSummary}>{p.offerSummary || '—'}</Typography>
                  </TableCell>
                  <TableCell>{p.projectNames?.length ?? 0} Projects</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{shortDate(p.startDate)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{shortDate(p.endDate)}</TableCell>
                  <TableCell><StatusChip status={p.status} daysLeft={p.daysLeft} /></TableCell>
                  <TableCell align="right">
                    <Button size="small" startIcon={<DescriptionIcon />}
                      onClick={(e) => { e.stopPropagation(); navigate(`/agency-care/promotions/${p.id}/print`); }}>
                      View PDF
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}
