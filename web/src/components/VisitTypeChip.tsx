import { Chip } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import type { VisitRecord } from '../api/visits';

/**
 * The Type cell of the visit lists: an office visit by its type, an activity of Activity Plan by its
 * type AND its state ("Call · Completed"), opening the activity - that is where its report is written.
 */
export default function VisitTypeChip({ record: r }: { record: VisitRecord }) {
  if (r.source !== 'visit_plan') return <Chip size="small" color="primary" label={r.visitTypeLabel} />;
  return (
    <Chip
      size="small" variant="outlined" clickable component={RouterLink} to={`/visits/${r.id}`}
      label={`${r.visitTypeLabel} · ${r.status}`} title="Open this activity"
    />
  );
}
