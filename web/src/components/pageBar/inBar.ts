import { useMediaQuery, useTheme } from '@mui/material';

/** Below this the page bar is there. The same as ResponsiveFilters' sheet. */
export const BAR_BELOW = 'md' as const;

export function useInBar(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down(BAR_BELOW));
}
