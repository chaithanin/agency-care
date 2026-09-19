import { Component, type ReactNode } from 'react';
import { Box, Typography, Button, Stack } from '@mui/material';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';

interface Props { children: ReactNode }
interface State { hasError: boolean; message?: string }

// Prevents a full-app white screen — if a render error occurs anywhere, show a recoverable error page instead
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown) {
    // log to the console (without crashing the app)
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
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
