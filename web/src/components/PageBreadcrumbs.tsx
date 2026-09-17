import { Breadcrumbs, Link, Typography } from '@mui/material';
import NavigateNextRoundedIcon from '@mui/icons-material/NavigateNextRounded';
import { Link as RouterLink } from 'react-router-dom';

export interface Crumb {
  label: string;
  /** Omit on the last crumb (the current page). */
  to?: string;
}

/**
 * Wayfinding for nested and detail pages (UX-020). Place it above the page title:
 *   <PageBreadcrumbs items={[{ label: 'Agencies', to: '/agencies' }, { label: agency.name }]} />
 * The last item is the current page and is not a link. Long names are truncated, never wrapped
 * into a second line.
 */
export default function PageBreadcrumbs({ items }: { items: Crumb[] }) {
  if (!items.length) return null;
  return (
    <Breadcrumbs
      aria-label="Breadcrumb"
      separator={<NavigateNextRoundedIcon fontSize="small" />}
      sx={{ mb: 1, fontSize: 13, '& .MuiBreadcrumbs-ol': { flexWrap: 'nowrap' }, '& .MuiBreadcrumbs-li': { minWidth: 0 } }}
    >
      {items.map((c, i) => {
        const last = i === items.length - 1;
        const sx = { display: 'block', maxWidth: { xs: 160, sm: 280 }, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
        return last || !c.to ? (
          <Typography key={i} color="text.primary" fontSize="inherit" fontWeight={600} sx={sx} aria-current={last ? 'page' : undefined} title={c.label}>
            {c.label}
          </Typography>
        ) : (
          <Link key={i} component={RouterLink} to={c.to} underline="hover" color="text.secondary" fontSize="inherit" sx={sx} title={c.label}>
            {c.label}
          </Link>
        );
      })}
    </Breadcrumbs>
  );
}
