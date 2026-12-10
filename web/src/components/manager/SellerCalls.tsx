import { Box, Stack, Typography } from '@mui/material';
import StaffName from '../StaffName';
import { CellNumber, num } from '../reportBlocks';

/** One seller of the Calls section: api/src/manager-report/manager-report.rules.ts `SellerCalls`. */
export interface SellerCallsRow {
  employeeId: string; name: string;
  calls: number; callsMissing: number; texts: number; textsMissing: number; planned: number;
  log: number; outbound: number; missed: number;
}
export type SellerCallsList = 'calls' | 'callsMissing' | 'texts' | 'textsMissing' | 'planned' | 'log' | 'outbound' | 'missed';

/**
 * Each seller's face with what they did on the phone in the period, under the Calls figures
 * (2026-12-10: "seller photos with the summary of the activity under each one, as a smart report").
 * Sits in the figures' own grid, so the first faces fill the room left beside "Missed / rejected".
 * Every number opens the calls or texts it counts; the face narrows the whole report to the seller.
 */
export default function SellerCallCard({ row: r, onOpen, onPerson }: {
  row: SellerCallsRow;
  onOpen: (list: SellerCallsList) => void;
  onPerson: () => void;
}) {
  const line = (label: string, n: number, list: SellerCallsList, missing?: { n: number; list: SellerCallsList }) => (
    <Stack direction="row" spacing={0.5} alignItems="baseline" sx={{ minHeight: 26 }}>
      <Typography sx={{ fontSize: 13, color: 'text.secondary', flex: 1, minWidth: 0 }} noWrap>{label}</Typography>
      <CellNumber n={n} label={`${label.toLowerCase()} of ${r.name}`} onClick={() => onOpen(list)} />
      {missing && missing.n > 0 && (
        <CellNumber n={missing.n} label={`${label.toLowerCase()} of ${r.name} without a report`} onClick={() => onOpen(missing.list)}>
          <Box component="span" sx={{ color: 'error.main', fontSize: 13 }}>{num(missing.n)} no report</Box>
        </CellNumber>
      )}
    </Stack>
  );
  return (
    <Box sx={{ p: 1.25, height: '100%', borderRadius: 1.5, border: '1px solid', borderColor: 'divider', borderLeft: '4px solid #0891b2', bgcolor: 'background.paper' }}>
      <Box component="button" type="button" onClick={onPerson} aria-label={`Show only ${r.name}`}
        sx={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%', mb: 0.5, borderRadius: 1, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <StaffName name={r.name} employeeId={r.employeeId} size={36} bold variant="body1" />
      </Box>
      {line('Calls made', r.calls, 'calls', { n: r.callsMissing, list: 'callsMissing' })}
      {line('Texts sent', r.texts, 'texts', { n: r.textsMissing, list: 'textsMissing' })}
      {line('Calls planned', r.planned, 'planned')}
      {line('Phone log', r.log, 'log')}
      {(r.outbound > 0 || r.missed > 0) && (
        <Stack direction="row" spacing={1} sx={{ pl: 1 }}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Out <CellNumber n={r.outbound} label={`outgoing calls of ${r.name}`} onClick={() => onOpen('outbound')} />
          </Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Missed <CellNumber n={r.missed} label={`missed and rejected calls of ${r.name}`} onClick={() => onOpen('missed')}>
              <Box component="span" sx={{ color: r.missed ? 'error.main' : undefined }}>{num(r.missed)}</Box>
            </CellNumber>
          </Typography>
        </Stack>
      )}
    </Box>
  );
}
