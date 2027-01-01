import { Link, Stack, Tooltip, Typography } from '@mui/material';
import PlaceRoundedIcon from '@mui/icons-material/PlaceRounded';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';

/**
 * Where a visit was, with a pin that opens the map (owner, 2026-12-30: "Show the location of meeting
 * example marina office or loveit showroom or agency office location. Or projects location. Pin. So
 * we can see we was also there"). The server works the place out (api/src/office-visit/visit-place.rules.ts).
 */
export type VisitPlaceKind = 'office' | 'showroom' | 'agency' | 'project' | 'online';
export interface VisitPlace { kind: VisitPlaceKind; label: string; mapUrl: string | null }

export default function VisitPlacePin({ place }: { place: VisitPlace | null | undefined }) {
  if (!place) return null;
  const online = place.kind === 'online';
  const Icon = online ? VideocamRoundedIcon : PlaceRoundedIcon;
  const body = (
    <Stack direction="row" alignItems="center" spacing={0.25} sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 16, color: online ? 'info.main' : 'error.main', flex: 'none' }} />
      <Typography component="span" fontSize={12} fontWeight={700} noWrap sx={{ minWidth: 0 }}>{place.label}</Typography>
      {place.mapUrl && <OpenInNewRoundedIcon sx={{ fontSize: 12, flex: 'none' }} />}
    </Stack>
  );
  if (!place.mapUrl) {
    return (
      <Tooltip title={online ? 'Held online' : 'No map link for this place yet'}>
        <span style={{ minWidth: 0, display: 'inline-flex' }}>{body}</span>
      </Tooltip>
    );
  }
  return (
    <Tooltip title="Open on the map">
      <Link
        href={place.mapUrl} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit"
        aria-label={`${place.label} on the map`}
        // the card opens the deal on a click; the pin opens the map instead
        onClick={(e) => e.stopPropagation()}
        sx={{ minWidth: 0, display: 'inline-flex' }}
      >
        {body}
      </Link>
    </Tooltip>
  );
}
