import { useEffect, useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  Stack,
  TextField,
  Button,
  List,
  ListItem,
  ListItemText,
  Chip,
  Alert,
  LinearProgress,
} from '@mui/material';
import DirectionsIcon from '@mui/icons-material/Directions';
import { api, errMsg } from '../api/client';
import { statusColor } from '../utils/status';
import { businessToday } from '../utils/today';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { useT } from '../i18n';
import { usePageState } from '../hooks/usePageState';

interface Stop {
  order: number;
  code: string;
  name: string;
  status: string;
}
interface RoutePlan {
  date: string;
  stops: Stop[];
  totalDistanceKm: number;
  skippedNoGps: number;
  mapsUrl: string | null;
}

const todayStr = () => businessToday();

export default function RoutePage() {
  const { t } = useT();
  const [date, setDate] = usePageState('route.date', todayStr);
  const [data, setData] = useState<RoutePlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (d: string) => {
    setLoading(true); setError(null);
    api.get('/route', { params: { date: d } })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load(date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>
          {t('rt.title')}
        </Typography>
        <TextField type="date" size="small" value={date} onChange={(e) => setDate(e.target.value)} />
      </Stack>

      {loading && <LinearProgress />}
      {error && <LoadError what="the route" error={error} onRetry={() => load(date)} />}

      {data && (
        <Paper sx={{ p: 2 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" useFlexGap>
            <Typography variant="body1">
              {`${data.stops.length} ${t('rt.stopsUnit')} · ${t('rt.totalDistLabel')} ~${data.totalDistanceKm} ${t('rt.kmUnit')}`}
            </Typography>
            {data.mapsUrl && (
              <Button
                variant="contained"
                startIcon={<DirectionsIcon />}
                component="a"
                href={data.mapsUrl}
                target="_blank"
              >
                {t('rt.openMaps')}
              </Button>
            )}
          </Stack>

          {data.skippedNoGps > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {`${t('rt.skippedPrefix')} ${data.skippedNoGps} ${t('rt.skippedSuffix')}`}
            </Alert>
          )}

          {data.stops.length === 0 ? (
            <EmptyState title={t('rt.noJobs')} message="Visits planned for this date that have GPS coordinates will appear here." />
          ) : (
            <List dense>
              {data.stops.map((s) => (
                <ListItem key={s.order} divider>
                  <Chip size="small" label={s.order} color="primary" sx={{ mr: 2 }} />
                  <ListItemText primary={s.name} secondary={s.code} />
                  {s.status === 'done' && <Chip size="small" color={statusColor(s.status, 'plan')} label={t('c.done')} />}
                </ListItem>
              ))}
            </List>
          )}
        </Paper>
      )}
    </Box>
  );
}
