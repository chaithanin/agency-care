import { Component, type ReactNode } from 'react';
import { Box, Typography, Button, Stack } from '@mui/material';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import { isChunkLoadError, reloadForStaleBuild } from '../utils/chunkReload';

interface Props { children: ReactNode }
interface State { hasError: boolean; message?: string; stale?: boolean }

// Prevents a full-app white screen — if a render error occurs anywhere, show a recoverable error page instead
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
      // A chunk that 404s is not a bug in the page — it is a page from the build we just replaced.
      stale: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: unknown) {
    // log to the console (without crashing the app)
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error);
    /**
     * Reload once for a stale build (2026-10-07). Done HERE rather than in
     * `getDerivedStateFromError`, which must stay a pure state computation.
     *
     * The old screen offered "Try again" for this, which re-imports the same missing URL and fails
     * again every time — the only button that could work was "Reload page", and nothing said so.
     */
    if (isChunkLoadError(error)) reloadForStaleBuild();
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    if (this.state.stale) {
      /**
       * Either the reload is already under way, or it was refused because this tab has reloaded
       * once already (or cannot remember that it did). Nothing here offers "Try again": for a file
       * that no longer exists, retrying the render is the one thing guaranteed not to help.
       */
      return (
        <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh', p: 3 }}>
          <Stack spacing={2} alignItems="center" role="alert" sx={{ maxWidth: 480, textAlign: 'center' }}>
            <ErrorOutlineRoundedIcon color="info" aria-hidden="true" sx={{ fontSize: 56 }} />
            <Typography variant="h6" fontWeight={800}>A new version is available</Typography>
            <Typography variant="body2" color="text.secondary">
              This tab was open while the app was updated, so part of it could not be loaded.
              Reloading gets the new version. Nothing you have saved is affected.
            </Typography>
            <Button variant="contained" onClick={() => window.location.reload()}>Reload now</Button>
          </Stack>
        </Box>
      );
    }
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh', p: 3 }}>
        <Stack spacing={2} alignItems="center" role="alert" sx={{ maxWidth: 480, textAlign: 'center' }}>
          <ErrorOutlineRoundedIcon color="error" aria-hidden="true" sx={{ fontSize: 56 }} />
          <Typography variant="h6" fontWeight={800}>A display error occurred</Typography>
          <Typography variant="body2" color="text.secondary">
            This page had a temporary problem. Try reloading. If the problem persists, contact your system administrator.
          </Typography>
          {this.state.message && (
            <Typography variant="caption" color="text.disabled" sx={{ wordBreak: 'break-word' }}>{this.state.message}</Typography>
          )}
          <Stack direction="row" spacing={1}>
            <Button variant="contained" onClick={() => this.setState({ hasError: false, message: undefined })}>Try again</Button>
            <Button variant="outlined" onClick={() => window.location.reload()}>Reload page</Button>
          </Stack>
        </Stack>
      </Box>
    );
  }
}
